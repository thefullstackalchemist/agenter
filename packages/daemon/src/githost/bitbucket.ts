/**
 * Bitbucket Cloud, read-only, over REST API 2.0 (https://developer.atlassian.com/cloud/bitbucket/rest/).
 * Auth: Atlassian account email + an API token with read scopes (app passwords were retired in 2026).
 * Bitbucket allows about 1,000 API requests an hour per user, so the poller spaces checks out (see budget()).
 */
import type { RemoteEvent, RepoRef } from "@agenters/core";
import { JsonClient } from "./http.js";
import { clip, HostError, tailLog, type FailureLog, type GitHost, type GitHostCredentials, type PollContext } from "./types.js";

interface BbUser { account_id?: string; uuid?: string; display_name?: string; nickname?: string }
interface Page<T> { values: T[]; next?: string }
interface BbPull {
  id: number;
  title: string;
  updated_on: string;
  author?: BbUser;
  source: { branch: { name: string }; commit?: { hash: string } };
  destination?: { branch: { name: string } };
  links: { html: { href: string } };
  reviewers?: BbUser[];
  participants?: { user: BbUser; role: string; approved: boolean; state?: string | null; participated_on?: string | null }[];
}
interface BbComment { id: number; created_on: string; deleted?: boolean; content: { raw: string }; user?: BbUser; inline?: { path: string; to?: number | null; from?: number | null }; links: { html?: { href: string } } }
interface BbPipeline { uuid: string; build_number: number; completed_on?: string; state: { name: string; result?: { name: string } }; target?: { ref_name?: string; selector?: { pattern?: string } } }

const FAILED = new Set(["FAILED", "ERROR"]);
const MAX_PR_DETAILS = 8;

export class BitbucketCloudHost implements GitHost {
  readonly kind = "bitbucket-cloud" as const;
  private http: JsonClient;
  private base: string;
  private web: string;

  constructor(creds: GitHostCredentials) {
    if (!creds.email) throw new HostError("Bitbucket Cloud needs your Atlassian account email with the API token.");
    this.base = creds.baseUrl.replace(/\/+$/, "");
    this.web = this.base.includes("api.bitbucket.org") ? "https://bitbucket.org" : this.base.replace(/\/2\.0$/, "");
    const basic = Buffer.from(`${creds.email}:${creds.token}`).toString("base64");
    this.http = new JsonClient({ authorization: `Basic ${basic}`, accept: "application/json" }, "Bitbucket");
  }

  get requests() {
    return this.http.requests;
  }

  async verify() {
    const u = await this.http.get<BbUser>(`${this.base}/user`);
    const accountId = u.account_id ?? u.uuid;
    if (!accountId) throw new HostError("Bitbucket didn't return an account for these credentials.");
    return { account: u.nickname ?? u.display_name ?? accountId, accountId };
  }

  async listRepos(): Promise<RepoRef[]> {
    const out: RepoRef[] = [];
    let url: string | undefined = `${this.base}/repositories?role=member&pagelen=100&sort=-updated_on`;
    for (let page = 0; url && page < 5; page++) {
      const p: Page<{ full_name: string; is_private: boolean; updated_on?: string }> = await this.http.get(url);
      out.push(...p.values.map((r) => ({ fullName: r.full_name, private: r.is_private, updatedAt: r.updated_on })));
      url = p.next;
    }
    return out;
  }

  async poll(repo: string, ctx: PollContext): Promise<RemoteEvent[]> {
    const r = `${this.base}/repositories/${repo}`;
    const since = ctx.since;
    const events: RemoteEvent[] = [];
    const base = { connectionId: ctx.connectionId, host: this.kind, repo };
    const idOf = (u?: BbUser) => u?.account_id ?? u?.uuid;
    const isMe = (u?: BbUser) => !!u && idOf(u) === ctx.accountId;
    const after = (t?: string | null) => !!t && Date.parse(t) > Date.parse(since);

    const pulls = (await this.http.get<Page<BbPull>>(`${r}/pullrequests?state=OPEN&pagelen=30&sort=-updated_on`)).values;
    const prs = new Map(pulls.map((p) => [p.id, { number: p.id, title: p.title, branch: p.source.branch.name, base: p.destination?.branch.name, mine: isMe(p.author) }]));
    const prByBranch = new Map(pulls.map((p) => [p.source.branch.name, p.id]));

    // Reviewers, approvals and comments need each PR; only look at PRs updated since the last check.
    for (const p of pulls.filter((p) => after(p.updated_on)).slice(0, MAX_PR_DETAILS)) {
      const detail = await this.http.get<BbPull>(`${r}/pullrequests/${p.id}`);
      const pr = prs.get(p.id);
      if (detail.reviewers?.some(isMe) && !(detail.participants ?? []).some((x) => isMe(x.user) && (x.approved || x.state)))
        events.push({ ...base, id: `bb:${ctx.connectionId}:rr:${repo}#${p.id}`, type: "pr.review_requested", at: p.updated_on, url: p.links.html.href, author: p.author?.display_name, pr });
      for (const x of detail.participants ?? []) {
        if (!after(x.participated_on)) continue;
        const verdict = x.state === "changes_requested" ? "Changes requested" : x.approved ? "Approved" : null;
        if (!verdict) continue;
        events.push({ ...base, id: `bb:${ctx.connectionId}:rv:${repo}#${p.id}:${idOf(x.user)}:${x.participated_on}`, type: "pr.review", at: x.participated_on!, url: p.links.html.href, author: x.user.display_name, self: isMe(x.user), pr, body: verdict });
      }
      // Merge conflicts show up as diffstat entries with a "merge conflict" status (checked for your PRs).
      if (isMe(p.author)) {
        const diff = (await this.http.get<Page<{ status: string; new?: { path: string } | null; old?: { path: string } | null }>>(`${r}/pullrequests/${p.id}/diffstat?pagelen=100`)).values;
        const conflicted = diff.filter((d) => /conflict/i.test(d.status)).map((d) => d.new?.path ?? d.old?.path).filter(Boolean);
        if (conflicted.length)
          events.push({ ...base, id: `bb:${ctx.connectionId}:conflict:${repo}#${p.id}:${detail.source.commit?.hash ?? p.updated_on}`, type: "pr.conflict", at: p.updated_on, url: p.links.html.href, pr, body: `Conflicts with ${detail.destination?.branch.name ?? "the target branch"} in ${conflicted.slice(0, 5).join(", ")}${conflicted.length > 5 ? "…" : ""}` });
      }
      const comments = (await this.http.get<Page<BbComment>>(`${r}/pullrequests/${p.id}/comments?pagelen=50&sort=-created_on`)).values;
      for (const c of comments) {
        if (c.deleted || !after(c.created_on)) continue;
        events.push({
          ...base,
          id: `bb:${ctx.connectionId}:c:${c.id}`,
          type: "pr.comment",
          at: c.created_on,
          url: c.links.html?.href ?? p.links.html.href,
          author: c.user?.display_name,
          self: isMe(c.user),
          pr,
          body: clip(c.content.raw),
          file: c.inline ? { path: c.inline.path, line: c.inline.to ?? c.inline.from ?? undefined } : undefined,
        });
      }
    }

    const pipelines = (await this.http.get<Page<BbPipeline>>(`${r}/pipelines/?pagelen=20&sort=-created_on`)).values;
    for (const pl of pipelines) {
      const result = pl.state.result?.name;
      if (pl.state.name !== "COMPLETED" || !result || !after(pl.completed_on)) continue;
      const failed = FAILED.has(result);
      if (!failed && result !== "SUCCESSFUL") continue; // stopped / skipped
      const branch = pl.target?.ref_name;
      const n = branch ? prByBranch.get(branch) : undefined;
      events.push({
        ...base,
        id: `bb:${ctx.connectionId}:pl:${pl.uuid}`,
        type: failed ? "ci.failed" : "ci.passed",
        at: pl.completed_on!,
        url: `${this.web}/${repo}/pipelines/results/${pl.build_number}`,
        pr: n ? prs.get(n) : undefined,
        ci: { name: `Pipeline #${pl.build_number}${pl.target?.selector?.pattern ? ` (${pl.target.selector.pattern})` : ""}`, branch, result: result.toLowerCase(), runId: pl.uuid },
      });
    }
    return events;
  }

  async failureLog(repo: string, ev: RemoteEvent): Promise<FailureLog | undefined> {
    const uuid = ev.ci?.runId;
    if (!uuid || !/^\{?[0-9a-f-]{36}\}?$/i.test(uuid)) return undefined;
    const r = `${this.base}/repositories/${repo}/pipelines/${encodeURIComponent(uuid)}`;
    const steps = (await this.http.get<Page<{ uuid: string; name?: string; state?: { result?: { name?: string } } }>>(`${r}/steps/?pagelen=50`)).values;
    const failed = steps.filter((s) => FAILED.has(s.state?.result?.name ?? ""));
    if (!failed.length) return undefined;
    const logs: string[] = [];
    for (const s of failed.slice(0, 2)) {
      try {
        logs.push(`## ${s.name ?? "step"}\n${tailLog(await this.http.text(`${r}/steps/${encodeURIComponent(s.uuid)}/log`), failed.length > 1 ? 80 : 150)}`);
      } catch (e) {
        logs.push(`## ${s.name ?? "step"}\n(log unavailable: ${(e as Error).message})`);
      }
    }
    return { steps: failed.map((s) => s.name ?? "step"), log: logs.join("\n\n") };
  }
}

/** Seconds between checks that keep a connection within half of Bitbucket's hourly allowance. */
export function bitbucketInterval(repos: number): number {
  const perPoll = 2 + 3 * 3; // PR list + pipelines + (detail + diffstat + comments) for a few updated PRs
  return Math.max(60, Math.ceil((repos * perPoll * 3600) / 500));
}
