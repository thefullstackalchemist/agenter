import { PROVIDER_DEFAULTS, saveConfig, type ProviderKind } from "@agenters/core";
import type { DaemonContext } from "../context.js";
import { HttpError, jsonBody } from "../http.js";
import type { Router } from "../router.js";
import { normalizeBaseUrl, providerAccount, providerSettings, testProvider } from "../services/provider.js";

const isKind = (v: unknown): v is ProviderKind => v === "openrouter" || v === "ollama";

/** Settings page: the harness model provider. Keys go to the secret store and are never returned. */
export function settingsRoutes(r: Router, ctx: DaemonContext) {
  const { config, secrets } = ctx;
  const persist = () => ctx.configFile && saveConfig(config, ctx.configFile);

  r.get("/api/settings", () => ({ provider: providerSettings(config.provider, secrets), secretStore: secrets.kind, defaults: PROVIDER_DEFAULTS }));

  r.put("/api/settings/provider", async ({ req }) => {
    const b = await jsonBody<{ kind?: unknown; baseUrl?: unknown; model?: unknown; apiKey?: unknown }>(req);
    if (!isKind(b.kind)) throw new HttpError(400, "kind must be openrouter or ollama");
    let baseUrl: string;
    try {
      baseUrl = normalizeBaseUrl(b.kind, typeof b.baseUrl === "string" ? b.baseUrl : undefined);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    if (typeof b.model !== "string" || !b.model.trim()) throw new HttpError(400, "pick a model");
    if (typeof b.apiKey === "string" && b.apiKey.trim()) secrets.set(providerAccount(b.kind), b.apiKey.trim());
    else if (b.apiKey === null) secrets.delete(providerAccount(b.kind));
    config.provider = { kind: b.kind, baseUrl, model: b.model.trim() };
    persist();
    const provider = providerSettings(config.provider, secrets);
    ctx.broadcast("settings", { provider });
    return { provider };
  });

  r.delete("/api/settings/provider", () => {
    if (config.provider) secrets.delete(providerAccount(config.provider.kind));
    config.provider = undefined;
    persist();
    ctx.broadcast("settings", { provider: null });
    return { provider: null };
  });

  r.post("/api/settings/provider/test", async ({ req }) => {
    const b = await jsonBody<{ kind?: unknown; baseUrl?: unknown; apiKey?: unknown }>(req);
    if (!isKind(b.kind)) throw new HttpError(400, "kind must be openrouter or ollama");
    let baseUrl: string;
    try {
      baseUrl = normalizeBaseUrl(b.kind, typeof b.baseUrl === "string" ? b.baseUrl : undefined);
    } catch (e) {
      return { ok: false, models: [], error: (e as Error).message };
    }
    const key = typeof b.apiKey === "string" && b.apiKey.trim() ? b.apiKey.trim() : secrets.get(providerAccount(b.kind));
    return testProvider(b.kind, baseUrl, key);
  });
}
