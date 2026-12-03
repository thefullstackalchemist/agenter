import fs from "node:fs";
import path from "node:path";
import { agentersPaths, findGitRoot } from "@agenters/core";
import { addWorktreeAtHead, defaultBranch, git, newPrUrl, pushHead, pushRemote } from "../githost/git.js";
import { buildBeaconPrompt } from "../githost/handoff.js";
import type { DaemonContext } from "../context.js";
import { HttpError, jsonBody } from "../http.js";
import type { Router } from "../router.js";

export function patrolRoutes(r: Router, ctx: DaemonContext) {
  const { patrols } = ctx;

  r.get("/api/patrols", ({ url }) => ({ patrols: patrols.list(url.searchParams.get("scout") ?? undefined) }));
  r.post("/api/patrols", async ({ req }) => patrols.create(await jsonBody(req)));
  r.patch("/api/patrols/:id", async ({ params, req }) => patrols.patch(params.id!, await jsonBody(req)));
  r.delete("/api/patrols/:id", ({ params }) => ({ ok: patrols.remove(params.id!) }));

  /** Start a check now. It runs in the background (minutes); progress arrives as "patrols" events. */
  r.post("/api/patrols/:id/run", ({ params }) => {
    const p = patrols.get(params.id!);
    if (!p) throw new HttpError(404, "no such patrol");
    if (p.running) throw new HttpError(409, "This patrol is already running.");
    void patrols.run(p.id).catch(() => {});
    return { ok: true };
  });

  // ---- beacons

  r.get("/api/beacons", () => ({ beacons: patrols.beacons(), unread: patrols.unreadBeacons() }));
  r.post("/api/beacons/read", async ({ req }) => {
    const b = await jsonBody<{ ids?: unknown }>(req);
    patrols.markBeaconsRead(b.ids === "all" ? "all" : Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === "string") : []);
    return { ok: true, unread: patrols.unreadBeacons() };
  });
  r.post("/api/beacons/:id/close", ({ params }) =>
    patrols.updateBeacon(params.id!, (b) => Object.assign(b, { closedAt: new Date().toISOString(), closedBy: "user", read: true })),
  );

  /** Prepare a fix: by default an isolated worktree of the project's current commit, and the task. */
  r.post("/api/beacons/:id/prepare", async ({ params, req }) => {
    const beacon = patrols.beacon(params.id!);
    if (!beacon) throw new HttpError(404, "no such beacon");
    const b = await jsonBody<{ isolated?: unknown }>(req);
    if (!fs.existsSync(beacon.project)) throw new HttpError(400, `The project folder is gone: ${beacon.project}`);
    const repo = findGitRoot(beacon.project);
    const isolated = b.isolated !== false;
    if (isolated && !repo) throw new HttpError(400, "The project isn't a git repository, so Agenters can't make an isolated copy. Choose “Work in my folder”.");
    let cwd = beacon.project;
    let handoff = { at: new Date().toISOString(), cwd, worktree: false } as NonNullable<typeof beacon.handoff>;
    if (isolated) {
      try {
        const wt = await addWorktreeAtHead({ repo: repo!, root: path.join(agentersPaths().home, "worktrees", path.basename(repo!)), label: `patrol-${beacon.patrolName}` });
        // Keep the same place inside the repo (a monorepo package, say).
        cwd = path.join(wt.path, path.relative(repo!, beacon.project));
        handoff = { at: handoff.at, cwd, worktree: true, branch: wt.localBranch, baseSha: wt.baseSha, remote: (await pushRemote(repo!))?.name };
      } catch (e) {
        throw new HttpError(400, `Couldn't make an isolated copy: ${(e as Error).message}`);
      }
    }
    patrols.updateBeacon(beacon.id, (x) => Object.assign(x, { handoff, read: true }));
    return { cwd, prompt: buildBeaconPrompt(beacon, { isolated, branch: handoff.branch }), handoff };
  });

  /** Push the fix's new branch (never an existing one, never forced) and link to opening a PR. */
  r.post("/api/beacons/:id/push", async ({ params }) => {
    const beacon = patrols.beacon(params.id!);
    const h = beacon?.handoff;
    if (!beacon || !h?.worktree || !h.branch || !h.baseSha) throw new HttpError(400, "Only fixes prepared in an isolated copy can be pushed from Agenters.");
    if (!h.remote) throw new HttpError(400, "The repository has no remote to push to.");
    if (!fs.existsSync(h.cwd)) throw new HttpError(400, "The isolated copy is gone.");
    const ahead = Number(await git(h.cwd, ["rev-list", "--count", `${h.baseSha}..HEAD`], 10_000));
    if (!ahead) throw new HttpError(400, "Nothing to push yet: the agent hasn't committed anything.");
    try {
      await pushHead(h.cwd, h.remote, h.branch);
    } catch (e) {
      throw new HttpError(400, `Push failed: ${(e as Error).message}`);
    }
    patrols.updateBeacon(beacon.id, (x) => (x.handoff = { ...h, pushedAt: new Date().toISOString() }));
    const remote = await pushRemote(h.cwd);
    const prUrl = remote ? newPrUrl(remote.url, h.branch, await defaultBranch(h.cwd, h.remote)) : undefined;
    return { ok: true, branch: h.branch, commits: ahead, prUrl };
  });
}
