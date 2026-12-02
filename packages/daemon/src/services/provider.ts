/**
 * The harness model provider: OpenRouter (cloud, needs a key) or Ollama (local). Both speak the
 * OpenAI-compatible API, so one client covers them. Only settings and connection tests live here for now;
 * the harness that uses the model comes later.
 */
import { PROVIDER_DEFAULTS, type ProviderConfig, type ProviderKind, type ProviderSettings, type SecretStore } from "@agenters/core";

export const providerAccount = (kind: ProviderKind) => `provider:${kind}`;

export interface ProviderTest {
  ok: boolean;
  models: string[];
  /** e.g. the OpenRouter key's label and remaining credit. */
  detail?: string;
  error?: string;
}

export function normalizeBaseUrl(kind: ProviderKind, url: string | undefined): string {
  const u = (url ?? "").trim().replace(/\/+$/, "") || PROVIDER_DEFAULTS[kind].baseUrl;
  const parsed = new URL(u); // throws on garbage
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("the address must start with http:// or https://");
  // A key must never travel unencrypted to a remote host.
  if (PROVIDER_DEFAULTS[kind].needsKey && parsed.protocol === "http:" && !isLoopback(parsed.hostname)) throw new Error("use https:// for a remote provider");
  return u;
}

function isLoopback(host: string) {
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

export function providerSettings(cfg: ProviderConfig | undefined, secrets: SecretStore): ProviderSettings | null {
  if (!cfg) return null;
  return { ...cfg, hasKey: secrets.get(providerAccount(cfg.kind)) !== undefined };
}

async function getJson(url: string, key: string | undefined, timeoutMs: number): Promise<{ status: number; body: unknown }> {
  const r = await fetch(url, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(timeoutMs) });
  const body = await r.json().catch(() => null);
  return { status: r.status, body };
}

/** Check the address (and key) by listing models. Nothing is sent to a model. */
export async function testProvider(kind: ProviderKind, baseUrl: string, key: string | undefined, timeoutMs = 10_000): Promise<ProviderTest> {
  try {
    let detail: string | undefined;
    if (kind === "openrouter") {
      if (!key) return { ok: false, models: [], error: "Add your OpenRouter API key." };
      const k = await getJson(`${baseUrl}/key`, key, timeoutMs);
      if (k.status === 401 || k.status === 403) return { ok: false, models: [], error: "OpenRouter rejected the API key." };
      if (k.status !== 200) return { ok: false, models: [], error: `OpenRouter answered HTTP ${k.status}.` };
      const d = (k.body as { data?: { label?: string; limit_remaining?: number | null; is_free_tier?: boolean } })?.data;
      detail = [d?.label && `key “${d.label}”`, typeof d?.limit_remaining === "number" && `$${d.limit_remaining.toFixed(2)} left`, d?.is_free_tier && "free tier"].filter(Boolean).join(" · ") || undefined;
    }
    const m = await getJson(`${baseUrl}/models`, key, timeoutMs);
    if (m.status !== 200) return { ok: false, models: [], error: `Listing models failed: HTTP ${m.status}.` };
    const models = ((m.body as { data?: { id?: unknown }[] })?.data ?? []).map((x) => x.id).filter((x): x is string => typeof x === "string").sort();
    if (kind === "ollama" && !models.length) return { ok: true, models, detail: "Ollama is running but has no models. Pull one, e.g. `ollama pull qwen3`." };
    return { ok: true, models, detail };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    if (err.name === "TimeoutError") return { ok: false, models: [], error: "No answer within 10s." };
    // fetch reports network failures as "fetch failed" with the reason in `cause`.
    if (err.message === "fetch failed" || err.cause?.code)
      return { ok: false, models: [], error: kind === "ollama" ? "Ollama isn't running at that address. Start it with `ollama serve` or open the Ollama app." : `Couldn't reach ${baseUrl} (${err.cause?.code ?? "network error"}).` };
    return { ok: false, models: [], error: err.message };
  }
}
