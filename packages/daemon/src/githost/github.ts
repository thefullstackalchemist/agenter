/**
 * GitHub, read-only, over the REST API (https://docs.github.com/rest). Each poll of a repo costs about four
 * requests plus one per recently updated PR; unchanged answers come back as free 304s.
 */
import type { RemoteEvent, RepoRef } from "@agenters/core";
import { JsonClient } from "./http.js";
import { clip, HostError, tailLog, type FailureLog, type GitHost, type GitHostCredentials, type PollContext } from "./types.js";

interface GhUser { login: string; id: number }
interface GhPull { number: number; title: string; updated_at: string; html_url: string; head: { ref: string; sha: string }; base?: { ref: string }; user: GhUser | null; requested_reviewers?: GhUser[]; mergeable?: boolean | null; mergeable_state?: string }
interface GhComment { id: number; html_url: string; body: string; created_at: string; user: GhUser | null; issue_url?: string; pull_request_url?: string; path?: string; line?: number | null; original_line?: number | null }
interface GhReview { id: number; state: string; body: string; submitted_at?: string; html_url: string; user: GhUser | null }
interface GhRun { id: number; run_attempt?: number; name?: string; display_title?: string; status: string; conclusion: string | null; head_branch: string; updated_at: string; html_url: string; pull_requests?: { number: number }[] }

const REVIEW_LABEL: Record<string, string> = { APPROVED: "Approved", CHANGES_REQUESTED: "Changes requested", COMMENTED: "Reviewed" };
const FAILED = new Set(["failure", "timed_out", "startup_failure", "action_required"]);
const MAX_PR_DETAILS = 10;

export class GitHubHost implements GitHost {
  readonly kind = "github" as const;
  private http: JsonClient;
  private base: string;

  constructor(creds: GitHostCredentials) {
    this.base = creds.baseUrl.replace(/\/+$/, "");
    this.http = new JsonClient({ authorization: `Bearer ${creds.token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "agenters" }, "GitHub");
  }

  get requests() {
    return this.http.requests;
  }

  async verify() {
    const u = await this.http.get<GhUser>(`${this.base}/user`);
    if (!u?.login) throw new HostError("GitHub didn't return an account for this token.");
    return { account: u.login, accountId: String(u.id) };
  }

  async listRepos(): Promise<RepoRef[]> {
    const out: RepoRef[] = [];
    for (let page = 1; page <= 5; page++) {
      const list = await this.http.get<{ full_name: string; private: boolean; updated_at?: string }[]>(`${this.base}/user/repos?per_page=100&sort=updated&page=${page}`);
      out.push(...list.map((r) => ({ fullName: r.full_name, private: r.private, updatedAt: r.updated_at })));
      if (list.length < 100) break;
    }
    return out;
  }

  async poll(repo: string, ctx: PollContext): Promise<RemoteEvent[]> {
    const r = `${this.base}/repos/${repo}`;
    const since = ctx.since;
    const events: RemoteEvent[] = [];
    const base = { connectionId: ctx.connectionId, host: this.kind, repo };
    const isMe = (u: GhUser | null) => !!u && String(u.id) === ctx.accountId;

    const pulls = await this.http.get<GhPull[]>(`${r}/pulls?state=open&sort=updated&direction=desc&per_page=30`);
    const prs = new Map(pulls.map((p) => [p.number, { number: p.number, title: p.title, branch: p.head.ref, base: p.base?.ref, mine: isMe(p.user) }]));
    const prByBranch = new Map(pulls.map((p) => [p.head.ref, p.number]));

    for (const p of pulls) {
      if (p.requested_reviewers?.some((u) => String(u.id) === ctx.accountId))
        events.push({ ...base, id: `gh:${ctx.connectionId}:rr:${repo}#${p.number}`, type: "pr.review_requested", at: p.updated_at, url: p.html_url, author: p.user?.login, pr: prs.get(p.number) });
    }

    const prNumber = (url: string | undefined) => Number(url?.split("/").pop());
    const issueComments = await this.http.get<GhComment[]>(`${r}/issues/comments?since=${encodeURIComponent(since)}&sort=updated&direction=desc&per_page=50`);
    for (const c of issueComments) {
      if (!c.html_url.includes("/pull/") || c.created_at <= since) continue; // issue comments, or edits of older ones
      const n = prNumber(c.issue_url);
      events.push({ ...base, id: `gh:${ctx.connectionId}:ic:${c.id}`, type: "pr.comment", at: c.created_at, url: c.html_url, author: c.user?.login, self: isMe(c.user), pr: prs.get(n) ?? { number: n }, body: clip(c.body) });
    }
    const reviewComments = await this.http.get<GhComment[]>(`${r}/pulls/comments?since=${encodeURIComponent(since)}&sort=updated&direction=desc&per_page=50`);
    for (const c of reviewComments) {
      if (c.created_at <= since) continue;
      const n = prNumber(c.pull_request_url);
      events.push({
        ...base,
        id: `gh:${ctx.connectionId}:rc:${c.id}`,
        type: "pr.comment",
        at: c.created_at,
        url: c.html_url,
        author: c.user?.login,
        self: isMe(c.user),
        pr: prs.get(n) ?? { number: n },
        body: clip(c.body),
        file: c.path ? { path: c.path, line: c.line ?? c.original_line ?? undefined } : undefined,
      });
    }

    // Review verdicts have no repo-wide endpoint: check recently updated open PRs only.
    for (const p of pulls.filter((p) => p.updated_at > since).slice(0, MAX_PR_DETAILS)) {
      const reviews = await this.http.get<GhReview[]>(`${r}/pulls/${p.number}/reviews?per_page=50`);
      for (const v of reviews) {
        if (!v.submitted_at || v.submitted_at <= since) continue;
        if (v.state === "COMMENTED" && !v.body?.trim()) continue; // its inline comments are reported on their own
        events.push({ ...base, id: `gh:${ctx.connectionId}:rv:${v.id}`, type: "pr.review", at: v.submitted_at, url: v.html_url, author: v.user?.login, self: isMe(v.user), pr: prs.get(p.number), body: clip([REVIEW_LABEL[v.state] ?? v.state, v.body?.trim()].filter(Boolean).join(": ")) });
      }
    }

    // Merge conflicts: GitHub computes `mergeable` per PR, so ask for each of your open PRs (unchanged answers are free 304s).
    for (const p of pulls.filter((p) => isMe(p.user)).slice(0, MAX_PR_DETAILS)) {
      const d = await this.http.get<GhPull>(`${r}/pulls/${p.number}`);
      if (d.mergeable === false && d.mergeable_state === "dirty")
        events.push({ ...base, id: `gh:${ctx.connectionId}:conflict:${repo}#${p.number}:${p.head.sha}`, type: "pr.conflict", at: d.updated_at, url: p.html_url, pr: prs.get(p.number), body: `Conflicts with ${p.base?.ref ?? "the base branch"}` });
    }

    const runs = await this.http.get<{ workflow_runs: GhRun[] }>(`${r}/actions/runs?per_page=20`);
    for (const run of runs.workflow_runs ?? []) {
      if (run.status !== "completed" || run.updated_at <= since || !run.conclusion) continue;
      const failed = FAILED.has(run.conclusion);
      if (!failed && run.conclusion !== "success") continue; // cancelled, skipped, neutral
      const n = run.pull_requests?.[0]?.number ?? prByBranch.get(run.head_branch);
      events.push({
        ...base,
        id: `gh:${ctx.connectionId}:run:${run.id}:${run.run_attempt ?? 1}`,
        type: failed ? "ci.failed" : "ci.passed",
        at: run.updated_at,
        url: run.html_url,
        pr: n ? (prs.get(n) ?? { number: n }) : undefined,
        ci: { name: run.name ?? run.display_title ?? "Workflow", branch: run.head_branch, result: run.conclusion, runId: String(run.id) },
      });
    }
    return events;
  }

  async failureLog(repo: string, ev: RemoteEvent): Promise<FailureLog | undefined> {
    if (!ev.ci?.runId || !/^\d+$/.test(ev.ci.runId)) return undefined;
    const r = `${this.base}/repos/${repo}`;
    const { jobs } = await this.http.get<{ jobs: { id: number; name: string; conclusion: string | null; steps?: { name: string; conclusion: string | null }[] }[] }>(`${r}/actions/runs/${ev.ci.runId}/jobs?filter=latest&per_page=50`);
    const failed = jobs.filter((j) => j.conclusion && FAILED.has(j.conclusion));
    if (!failed.length) return undefined;
    const steps = failed.flatMap((j) => (j.steps ?? []).filter((s) => s.conclusion && FAILED.has(s.conclusion)).map((s) => `${j.name} › ${s.name}`));
    const logs: string[] = [];
    for (const j of failed.slice(0, 2)) {
      try {
        logs.push(`## ${j.name}\n${tailLog(await this.http.text(`${r}/actions/jobs/${j.id}/logs`), failed.length > 1 ? 80 : 150)}`);
      } catch (e) {
        logs.push(`## ${j.name}\n(log unavailable: ${(e as Error).message})`);
      }
    }
    return { steps, log: logs.join("\n\n") };
  }
}
