import { HostError } from "./types.js";

/**
 * GET JSON with conditional requests: responses are cached by URL with their ETag, and a 304 returns the
 * cached body. On GitHub, 304s don't count against the rate limit, which makes polling every minute cheap.
 */
export class JsonClient {
  private cache = new Map<string, { etag: string; body: unknown }>();
  /** Requests made, for tests and rate budgeting. */
  requests = 0;

  constructor(
    private headers: Record<string, string>,
    private hostLabel: string,
    private timeoutMs = 20_000,
  ) {}

  /** GET a text resource (CI logs). Redirects are followed; fetch drops the auth header when leaving the host. */
  async text(url: string, maxBytes = 2_000_000): Promise<string> {
    this.requests++;
    const r = await fetch(url, { headers: this.headers, signal: AbortSignal.timeout(this.timeoutMs) }).catch((e: Error) => {
      throw new HostError(`Couldn't reach ${this.hostLabel}: ${e.message}`);
    });
    if (!r.ok) throw new HostError(r.status === 401 || r.status === 403 ? `${this.hostLabel} refused the log (HTTP ${r.status}): the token may lack read access to Actions/Pipelines.` : `${this.hostLabel} answered HTTP ${r.status} for the log.`, r.status);
    const t = await r.text();
    return t.length > maxBytes ? t.slice(-maxBytes) : t;
  }

  async get<T>(url: string): Promise<T> {
    const cached = this.cache.get(url);
    this.requests++;
    let r: Response;
    try {
      r = await fetch(url, { headers: { ...this.headers, ...(cached ? { "if-none-match": cached.etag } : {}) }, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (e) {
      const err = e as Error & { cause?: { code?: string } };
      throw new HostError(err.name === "TimeoutError" ? `${this.hostLabel} didn't answer in time.` : `Couldn't reach ${this.hostLabel}${err.cause?.code ? ` (${err.cause.code})` : ""}.`);
    }
    if (r.status === 304 && cached) return cached.body as T;
    if (r.status === 401) throw new HostError(`${this.hostLabel} rejected the token (expired or revoked?).`, 401);
    if (r.status === 403 || r.status === 429) {
      const reset = r.headers.get("x-ratelimit-reset");
      const limited = r.headers.get("x-ratelimit-remaining") === "0" || r.status === 429;
      throw new HostError(
        limited ? `${this.hostLabel} rate limit reached${reset ? `; resets ${new Date(Number(reset) * 1000).toLocaleTimeString()}` : ""}.` : `${this.hostLabel} refused access (HTTP 403): the token may lack a permission.`,
        r.status,
      );
    }
    if (r.status === 404) throw new HostError(`Not found on ${this.hostLabel} (or the token can't see it).`, 404);
    if (!r.ok) throw new HostError(`${this.hostLabel} answered HTTP ${r.status}.`, r.status);
    const body = (await r.json()) as T;
    const etag = r.headers.get("etag");
    if (etag) this.cache.set(url, { etag, body });
    if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value!);
    return body;
  }
}
