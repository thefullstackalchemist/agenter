import { useCallback, useEffect, useState } from "react";
import type { Api, VariantInfo } from "./api";
import { shortPath } from "./format";

const inside = (cwd: string, dir: string) => cwd === dir || cwd.startsWith(`${dir}/`);

/** The variant a chat's folder belongs to (including earlier copies of a reopened variant). */
export function useVariantFor(api: Api, project: string | null, cwd: string | null) {
  const [variant, setVariant] = useState<VariantInfo | null>(null);
  const load = useCallback(() => {
    if (!project || !cwd) return setVariant(null);
    api.variants(project).then(
      (r) => setVariant(r.variants.find((v) => [v.path, ...(v.pastPaths ?? [])].some((p) => inside(cwd, p))) ?? null),
      () => setVariant(null),
    );
  }, [api, project, cwd]);
  useEffect(() => {
    load();
    // Also after each agent reply: its commits change the count.
    return api.subscribe((t, d) => (t === "variants" || (t === "chat" && (d as { event?: { type?: string } }).event?.type === "turn_end")) && load());
  }, [api, load]);
  return { variant, reload: load };
}

/** Under a variant chat's header: where it is, and Converge / Discard. */
export function VariantBar({ api, variant, onChanged }: { api: Api; variant: VariantInfo; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const st = variant.state;
  const run = (label: string, fn: () => Promise<unknown>) => async () => {
    setBusy(label);
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  if (variant.status !== "active")
    return (
      <div className="variant-bar closed">
        <span className="variant-tag">Variant</span> <code>⎇ {variant.branch}</code>
        <span className="muted small">
          {variant.status === "converged" ? `converged into ${shortPath(variant.project)}${variant.pushedTo ? `, pushed to ${variant.pushedTo}` : ""}` : "discarded"}. Send a message to reopen it in a fresh copy.
        </span>
      </div>
    );
  return (
    <div className="variant-bar">
      <span className="variant-tag">Variant</span> <code>⎇ {variant.branch}</code>
      <span className="muted small" title={variant.path}>
        of {shortPath(variant.project)}
        {st ? ` · ${st.ahead} commit${st.ahead === 1 ? "" : "s"}${st.dirty.length ? ` · ${st.dirty.length} uncommitted` : ""}` : ""}
      </span>
      <span className="spacer" />
      <button disabled={!!busy} title="Bring the branch into your project and delete this copy" onClick={run("converge", () => api.convergeVariant(variant.id, false))}>
        {busy === "converge" ? "Converging…" : "Converge"}
      </button>
      <button disabled={!!busy} title="Push the branch, bring it into your project and delete this copy" onClick={run("push", () => api.convergeVariant(variant.id, true))}>
        {busy === "push" ? "Pushing…" : "Converge & push"}
      </button>
      <button
        className="ghost danger"
        disabled={!!busy}
        onClick={run("discard", async () => {
          const lose = st && (st.ahead || st.dirty.length);
          if (!confirm(lose ? `Discard this variant? Its ${st!.ahead} commit(s) and ${st!.dirty.length} uncommitted file(s) will be lost.` : "Discard this variant and delete its copy?")) return;
          await api.discardVariant(variant.id, !!lose);
        })}
      >
        Discard
      </button>
      {error && <div className="chat-error">{error}</div>}
    </div>
  );
}

/** Settings: where variant copies are made. */
export function VariantsCard({ api }: { api: Api }) {
  const [root, setRoot] = useState("");
  const [saved, setSaved] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    api.variants().then((r) => (setRoot(r.root), setSaved(r.root)), () => {});
  }, [api]);
  return (
    <section className="card">
      <h2>Variants</h2>
      <p className="note">
        A variant is a perishable copy of a project on its own branch, for chats that work in parallel. Copies are instant on macOS (APFS clones share disk until files change) and are deleted when you converge or discard them.
      </p>
      <label className="field">
        <span>Folder for variant copies</span>
        <input className="mono" value={root} onChange={(e) => setRoot(e.target.value)} />
      </label>
      <div className="row">
        <button
          className="primary"
          disabled={root.trim() === saved}
          onClick={async () => {
            try {
              const r = await api.setVariantsRoot(root.trim());
              setRoot(r.root);
              setSaved(r.root);
              setMsg("Saved. New variants go here.");
            } catch (e) {
              setMsg((e as Error).message);
            }
          }}
        >
          Save
        </button>
        <button className="ghost" onClick={async () => { const r = await api.setVariantsRoot(""); setRoot(r.root); setSaved(r.root); setMsg("Back to the default."); }}>
          Use default
        </button>
        {msg && <span className="muted small">{msg}</span>}
      </div>
    </section>
  );
}
