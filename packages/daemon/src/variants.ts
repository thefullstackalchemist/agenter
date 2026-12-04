/**
 * Variants: parallel branches of a project, each in a perishable copy of the project folder.
 *
 * Branching out clones the project folder (instant on APFS), resets the copy to a clean tree (dependencies
 * and .env stay, being ignored files), and creates the branch there. Chats in the copy are listed under the
 * original project. Converging brings the branch's commits into the original repo (fast-forward only),
 * optionally pushes it, and deletes the copy. A converged variant's chat can continue: reopening makes a
 * new copy on that branch and the chat resumes there.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { findGitRoot, platform, readJson, toStoredPath, writeJson, type VariantInfo, type VariantStep } from "@agenters/core";
import { git, isSafeBranch, slugify, protectedBranches, pushHead, pushRemote } from "./githost/git.js";
import { HttpError } from "./http.js";

/** A resolved start point: what to branch from, and a remote branch to fetch first. */
interface Source {
  ref: string;
  label: string;
  fetch?: { remote: string; branch: string; required?: boolean };
}

/** Writing out or cleaning a large tree can take minutes. */
const SLOW_GIT_MS = 10 * 60_000;

const stamp = (d: Date) => d.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");

export class VariantService {
  constructor(
    private file: string,
    private root: () => string,
    private broadcast: (type: string, data: unknown) => void,
    private log: (msg: string) => void,
  ) {}

  private readAll(): VariantInfo[] {
    return readJson<VariantInfo[]>(this.file, []);
  }

  private writeAll(list: VariantInfo[]) {
    writeJson(this.file, list);
  }

  private save(v: VariantInfo) {
    const list = this.readAll();
    const i = list.findIndex((x) => x.id === v.id);
    if (i >= 0) list[i] = v;
    else list.unshift(v);
    this.writeAll(list);
    this.broadcast("variants", { variant: v });
  }

  list(project?: string): VariantInfo[] {
    const p = project && toStoredPath(project);
    return this.readAll().filter((v) => !p || v.project === p);
  }

  get(id: string): VariantInfo | undefined {
    return this.readAll().find((v) => v.id === id);
  }

  /**
   * The variant a folder belongs to (any past copy too, so old chats keep their project). Includes the
   * paths of earlier copies of a reopened variant.
   */
  forPath(cwd: string | undefined): VariantInfo | undefined {
    if (!cwd) return undefined;
    const c = toStoredPath(cwd);
    return this.readAll().find((v) => [v.path, ...(v.pastPaths ?? [])].some((p) => c === p || c.startsWith(`${p}/`)));
  }

  /** Is this path one of ours, inside the variants folder? Guards every deletion. */
  private owned(p: string): boolean {
    const root = toStoredPath(path.resolve(this.root()));
    const real = toStoredPath(path.resolve(p));
    return real.startsWith(`${root}/`) && real.length > root.length + 1 && this.readAll().some((v) => v.path === real);
  }

  async state(v: VariantInfo): Promise<NonNullable<VariantInfo["state"]>> {
    if (!fs.existsSync(path.join(v.path, ".git"))) return { exists: false, dirty: [], ahead: 0 };
    const dirty = (await git(v.path, ["status", "--porcelain"], 15_000)).split("\n").filter(Boolean).map((l) => l.slice(3));
    const ahead = Number(await git(v.path, ["rev-list", "--count", `${v.baseSha}..HEAD`], 10_000).catch(() => "0"));
    return { exists: true, dirty, ahead };
  }

  async withState(v: VariantInfo): Promise<VariantInfo> {
    return { ...v, state: await this.state(v).catch(() => ({ exists: fs.existsSync(v.path), dirty: [], ahead: 0 })) };
  }

  /** A new, unused folder for a copy of `project` on `branch`. */
  private newDir(project: string, branch: string): string {
    const dir = toStoredPath(path.join(this.root(), `${path.basename(project)}-${stamp(new Date())}-${slugify(branch, 40)}`));
    // Taken on disk, or by a copy still being made.
    const taken = fs.existsSync(dir) || this.readAll().some((v) => v.path === dir);
    return taken ? `${dir}-${crypto.randomBytes(2).toString("hex")}` : dir;
  }

  /** Copy the project into `dir` and get the copy onto `branch`: new from the current commit (or the remote default), or an existing one. */
  private async materialize(
    project: string,
    dir: string,
    branch: string,
    opts: { from?: Source; existing?: boolean; withIgnored?: boolean },
    onStep: (step: VariantStep) => void = () => {},
  ): Promise<{ baseSha: string; from?: string }> {
    fs.mkdirSync(this.root(), { recursive: true });
    const current = await git(project, ["rev-parse", "--abbrev-ref", "HEAD"], 5000).catch(() => undefined);
    onStep("copying");
    // The whole folder (ignored files included, so it runs without reinstalling), or only the repository,
    // whose files the reset below writes out: much faster when node_modules and builds are most of the project.
    if (opts.withIgnored) await platform.cloneDir(project, dir);
    else {
      fs.mkdirSync(dir);
      await platform.cloneDir(path.join(project, ".git"), path.join(dir, ".git"));
    }
    try {
      // A clean slate: drop the uncommitted changes and stashes that came along (the copy's own; the project's stay).
      onStep("cleaning");
      await git(dir, ["reset", "--hard", "--quiet"], SLOW_GIT_MS);
      await git(dir, ["clean", "-fd", "--quiet"], SLOW_GIT_MS);
      await git(dir, ["stash", "clear"]);
      onStep("branch");
      const remote = (await pushRemote(dir).catch(() => undefined))?.name;
      if (opts.existing) {
        const local = await git(dir, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], 5000).then(() => true, () => false);
        if (!local && remote) await git(dir, ["fetch", "--no-tags", remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`]);
        await git(dir, local ? ["switch", "--quiet", branch] : ["switch", "--quiet", "-c", branch, "--track", `${remote}/${branch}`]);
      } else {
        const src = opts.from;
        // A remote start branch: fetch it so the variant starts from its latest commit. If it was only found on
        // the remote, the fetch must work; otherwise an offline copy starts from what was fetched before.
        if (src?.fetch) {
          const got = git(dir, ["fetch", "--no-tags", src.fetch.remote, `+refs/heads/${src.fetch.branch}:refs/remotes/${src.fetch.remote}/${src.fetch.branch}`]);
          await (src.fetch.required ? got : got.catch(() => undefined));
        }
        await git(dir, ["switch", "--quiet", "--no-track", "-c", branch, src?.ref ?? "HEAD"]);
      }
      const from = opts.from?.label ?? current;
      return { baseSha: await git(dir, ["rev-parse", "HEAD"], 5000), from: from === "HEAD" ? undefined : from };
    } catch (e) {
      platform.removeDir(dir);
      throw e;
    }
  }

  /** The project's branches (local first, then ones only on its remote), for picking where a variant starts. */
  async branches(project: string): Promise<{ current?: string; branches: string[] }> {
    const root = findGitRoot(project);
    if (!root) throw new HttpError(400, "Not a git repository.");
    const refs = async (prefix: string) => (await git(root, ["for-each-ref", "--format=%(refname:short)", prefix], 10_000).catch(() => "")).split("\n").filter(Boolean);
    const remote = (await pushRemote(root).catch(() => undefined))?.name;
    const local = await refs("refs/heads");
    const onRemote = remote ? (await refs(`refs/remotes/${remote}`)).filter((r) => r !== `${remote}/HEAD` && r !== remote).map((r) => r.slice(remote.length + 1)) : [];
    const current = await git(root, ["rev-parse", "--abbrev-ref", "HEAD"], 5000).catch(() => undefined);
    return { current: current === "HEAD" ? undefined : current, branches: [...new Set([...local, ...onRemote])] };
  }

  /**
   * Where a new variant starts: empty means the project's current commit. Otherwise the branch as it is on the
   * remote (fetched when the copy is made, so it's the latest), else a local-only branch, else a tag or commit.
   * Checked before anything is copied.
   */
  private async resolveFrom(root: string, from: unknown): Promise<Source | undefined> {
    const name = typeof from === "string" ? from.trim() : "";
    if (!name) return undefined;
    if (!isSafeBranch(name)) throw new HttpError(400, `"${name}" isn't a valid start branch name.`);
    const has = (ref: string) => git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], 5000).then(() => true, () => false);
    const remote = (await pushRemote(root).catch(() => undefined))?.name;
    const onRemote = remote && name.startsWith(`${remote}/`) ? name.slice(remote.length + 1) : name;
    if (remote) {
      const viaRemote = { ref: `${remote}/${onRemote}`, label: `${remote}/${onRemote}` };
      // Fetched before: fetch again for the latest, or use what's there when offline.
      if (await has(`refs/remotes/${remote}/${onRemote}`)) return { ...viaRemote, fetch: { remote, branch: onRemote } };
      // Never fetched: ask the remote (a branch a teammate just pushed); then the fetch must work.
      const listed = await git(root, ["ls-remote", "--heads", remote, `refs/heads/${onRemote}`], 15_000).catch(() => "");
      if (listed.trim()) return { ...viaRemote, fetch: { remote, branch: onRemote, required: true } };
    }
    if (await has(`refs/heads/${name}`)) return { ref: name, label: name }; // only local
    if (await has(name)) return { ref: name, label: name }; // a tag or a commit
    throw new HttpError(400, `There's no branch "${name}" in this project${remote ? ` or on ${remote}` : ""}. Check the start branch.`);
  }

  /** Change some fields of a variant and tell the UI. */
  patch(id: string, fields: Partial<VariantInfo>): VariantInfo {
    const v = { ...this.get(id)!, ...fields };
    this.save(v);
    return v;
  }

  /** Variants left preparing by a daemon that stopped: their copy never finished. */
  recover() {
    for (const v of this.readAll().filter((x) => x.status === "preparing")) {
      if (fs.existsSync(v.path)) platform.removeDir(v.path);
      this.patch(v.id, { status: "failed", pendingChat: undefined, error: "Agenters stopped while this variant was being prepared." });
    }
  }

  /** Make a variant and wait until its copy is ready. */
  async create(b: { project?: unknown; branch?: unknown; from?: unknown; existing?: unknown; withIgnored?: unknown }): Promise<VariantInfo> {
    return (await this.begin(b)).ready;
  }

  /**
   * Check the request, record the variant as preparing, and make its copy in the background (copying a large
   * project takes a while). `ready` settles when the copy is usable, or fails (the variant is then "failed").
   */
  async begin(b: { project?: unknown; branch?: unknown; from?: unknown; existing?: unknown; withIgnored?: unknown; pendingChat?: boolean }): Promise<{ variant: VariantInfo; ready: Promise<VariantInfo> }> {
    const project = typeof b.project === "string" ? b.project : "";
    const root = project && findGitRoot(project);
    if (!root) throw new HttpError(400, "Variants need a git repository: pick a project folder inside one.");
    if (fs.statSync(path.join(root, ".git")).isFile()) throw new HttpError(400, "This folder is a git worktree; make variants from the main checkout.");
    const branch = typeof b.branch === "string" ? b.branch.trim() : "";
    if (!isSafeBranch(branch)) throw new HttpError(400, "Pick a branch name: letters, digits, '.', '_', '-' and '/'.");
    const existing = b.existing === true;
    if (!existing) {
      const taken = await git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], 5000).then(() => true, () => false);
      if (taken) throw new HttpError(409, `Branch ${branch} already exists. Pick another name, or open it as an existing branch.`);
    }
    if ((await protectedBranches(root, "origin").catch(() => new Set(["main", "master"]))).has(branch) && !existing)
      throw new HttpError(400, `${branch} is a protected branch; variants work on their own branch.`);
    const from = existing ? undefined : await this.resolveFrom(root, b.from);
    const v: VariantInfo = { id: crypto.randomBytes(5).toString("hex"), project: toStoredPath(root), path: this.newDir(root, branch), branch, baseSha: "", createdAt: new Date().toISOString(), status: "preparing", step: "copying", pendingChat: b.pendingChat || undefined, withIgnored: b.withIgnored === true || undefined };
    this.save(v);
    const ready = this.materialize(root, v.path, branch, { from, existing, withIgnored: v.withIgnored }, (step) => this.patch(v.id, { step })).then(
      (m) => {
        this.log(`variant ${v.id}: ${branch} at ${v.path}`);
        return this.patch(v.id, { status: "active", step: v.pendingChat ? "starting" : undefined, baseSha: m.baseSha, from: m.from });
      },
      (e: Error) => {
        const error = `Couldn't make the variant: ${e.message}`;
        this.patch(v.id, { status: "failed", pendingChat: undefined, error }); // `step` stays: where it failed
        throw new HttpError(400, error);
      },
    );
    return { variant: v, ready };
  }

  /**
   * Bring the branch into the original repo (fast-forward only), optionally push it, then delete the copy.
   * Refuses while the copy has uncommitted changes.
   */
  async converge(id: string, opts: { push?: boolean }): Promise<VariantInfo> {
    const v = this.get(id);
    if (!v) throw new HttpError(404, "no such variant");
    if (v.status !== "active") throw new HttpError(409, v.status === "preparing" ? "This variant is still being prepared." : `This variant was already ${v.status}.`);
    const st = await this.state(v);
    if (!st.exists) throw new HttpError(409, "The variant's copy is gone.");
    if (st.dirty.length) throw new HttpError(409, `The variant has uncommitted changes (${st.dirty.slice(0, 5).join(", ")}${st.dirty.length > 5 ? "…" : ""}). Ask the agent to commit them, or discard.`);
    let pushedTo: string | undefined;
    if (opts.push) {
      const remote = (await pushRemote(v.path))?.name;
      if (!remote) throw new HttpError(400, "The repository has no remote to push to.");
      if ((await protectedBranches(v.path, remote)).has(v.branch)) throw new HttpError(400, `Agenters never pushes to ${v.branch}.`);
      try {
        await pushHead(v.path, remote, v.branch);
      } catch (e) {
        throw new HttpError(400, `Push failed: ${(e as Error).message}`);
      }
      pushedTo = `${remote}/${v.branch}`;
    }
    if (st.ahead > 0) {
      const current = await git(v.project, ["rev-parse", "--abbrev-ref", "HEAD"], 5000).catch(() => "");
      try {
        if (current === v.branch) {
          // The project has this branch checked out: fast-forward it, only if its tree is clean.
          const dirty = (await git(v.project, ["status", "--porcelain", "--untracked-files=no"], 15_000)).trim();
          if (dirty) throw new Error(`your checkout is on ${v.branch} with uncommitted changes`);
          await git(v.project, ["pull", "--ff-only", "--no-rebase", "--quiet", v.path, v.branch]);
        } else await git(v.project, ["fetch", "--no-tags", "--quiet", v.path, `refs/heads/${v.branch}:refs/heads/${v.branch}`]);
      } catch (e) {
        throw new HttpError(409, `Couldn't bring ${v.branch} into ${v.project}: ${(e as Error).message}. The variant is kept.${pushedTo ? ` (It was pushed to ${pushedTo}.)` : ""}`);
      }
    }
    const done: VariantInfo = { ...v, status: "converged", closedAt: new Date().toISOString(), pushedTo };
    this.save(done);
    this.removeCopy(done);
    return done;
  }

  /** Delete the copy without bringing anything back. Needs `force` when it holds commits or changes. */
  async discard(id: string, force: boolean): Promise<VariantInfo> {
    const v = this.get(id);
    if (!v) throw new HttpError(404, "no such variant");
    if (v.status === "preparing") throw new HttpError(409, "This variant is still being prepared.");
    if (v.status !== "active" && v.status !== "failed") throw new HttpError(409, `This variant was already ${v.status}.`);
    const st = await this.state(v).catch(() => ({ exists: false, dirty: [], ahead: 0 }));
    if (!force && (st.ahead > 0 || st.dirty.length)) throw new HttpError(409, `The variant has ${st.ahead} commit(s) and ${st.dirty.length} changed file(s) that would be lost.`);
    const done: VariantInfo = { ...v, status: "discarded", closedAt: new Date().toISOString() };
    this.save(done);
    this.removeCopy(done);
    return done;
  }

  /** For continuing a chat whose copy is gone: a new copy on the variant's branch. */
  async reopen(id: string): Promise<VariantInfo> {
    const v = this.get(id);
    if (!v) throw new HttpError(404, "no such variant");
    if (v.status === "active" && fs.existsSync(v.path)) return v;
    if (!fs.existsSync(v.project)) throw new HttpError(400, `The project folder is gone: ${v.project}`);
    const hasBranch = await git(v.project, ["rev-parse", "--verify", "--quiet", `refs/heads/${v.branch}`], 5000).then(() => true, () => false);
    if (!hasBranch && v.status === "discarded") throw new HttpError(409, `This variant was discarded and ${v.branch} doesn't exist in the project.`);
    const dir = this.newDir(v.project, v.branch);
    let m;
    try {
      m = await this.materialize(v.project, dir, v.branch, { existing: hasBranch, withIgnored: v.withIgnored });
    } catch (e) {
      throw new HttpError(400, `Couldn't reopen the variant: ${(e as Error).message}`);
    }
    const past = [...(v.pastPaths ?? []), v.path];
    const next = { ...v, path: dir, baseSha: m.baseSha, status: "active" as const, closedAt: undefined, pastPaths: past, error: undefined };
    this.save(next);
    this.log(`variant ${v.id}: reopened at ${next.path}`);
    return next;
  }

  /** Delete a closed variant's copy. The work is already saved, so a failure is logged, not thrown. */
  private removeCopy(v: VariantInfo) {
    try {
      this.remove(v.path);
    } catch (e) {
      this.log(`variant ${v.id}: couldn't delete the copy at ${v.path}: ${(e as Error).message}`);
    }
  }

  private remove(dir: string) {
    if (!this.owned(dir)) throw new HttpError(500, `Refusing to delete ${dir}: it isn't a variant folder.`);
    platform.removeDir(dir);
  }
}
