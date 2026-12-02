/**
 * Secret redaction. Runs on every payload before it is written to disk.
 * Strategy: (1) any value under a secret-looking key is replaced, (2) known token formats are replaced
 * anywhere inside strings, (3) `NAME=value` / `"name": "value"` assignments with a secret-looking name are
 * replaced. False positives are acceptable; leaks are not.
 */
export const REDACTED = "[REDACTED]";

const SECRET_WORDS = new Set([
  "password", "passwd", "passphrase", "pwd", "secret", "secrets", "token", "apikey", "auth",
  "authorization", "cookie", "cookies", "credential", "credentials", "privatekey", "signature",
]);
const SECRET_PAIRS = new Set([
  "api_key", "access_key", "secret_key", "private_key", "client_secret", "session_key", "signing_key",
  "encryption_key", "master_key", "account_key",
]);

/** True for names such as OPENAI_API_KEY, accessToken, x-api-key, password. False for max_tokens, author. */
export function isSecretKey(name: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    if (SECRET_WORDS.has(words[i]!)) return true;
    if (i + 1 < words.length && SECRET_PAIRS.has(`${words[i]}_${words[i + 1]}`)) return true;
  }
  return false;
}

interface Pattern {
  re: RegExp;
  replace: string | ((...m: string[]) => string);
}

const PATTERNS: Pattern[] = [
  { re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, replace: REDACTED },
  { re: /\bsk-ant-[A-Za-z0-9_-]{10,}/g, replace: REDACTED },
  { re: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}/g, replace: REDACTED },
  { re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, replace: REDACTED },
  { re: /\bgithub_pat_[A-Za-z0-9_]{20,}/g, replace: REDACTED },
  { re: /\bglpat-[A-Za-z0-9_-]{20,}/g, replace: REDACTED },
  { re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replace: REDACTED },
  { re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, replace: REDACTED },
  { re: /\bAIza[0-9A-Za-z_-]{35}/g, replace: REDACTED },
  { re: /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/g, replace: REDACTED },
  { re: /\bnpm_[A-Za-z0-9]{36}\b/g, replace: REDACTED },
  { re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, replace: REDACTED },
  // Authorization: Bearer xxx / Basic xxx
  { re: /\b(Bearer|Basic|Token)(\s+)[A-Za-z0-9._~+/=-]{8,}/g, replace: (_m, kind, sp) => `${kind}${sp}${REDACTED}` },
  // scheme://user:password@host
  { re: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:)[^\s@/]+@/gi, replace: (_m, prefix) => `${prefix}${REDACTED}@` },
  // --password value / --token=value
  {
    re: /(--?[A-Za-z][A-Za-z0-9-]*)([= ])("[^"]*"|'[^']*'|[^\s"']+)/g,
    replace: (m, flag, sep) => (isSecretKey(flag) ? `${flag}${sep}${REDACTED}` : m),
  },
  // NAME=value, NAME: value, "name": "value", 'name' = 'value'
  {
    re: /(["']?)([A-Za-z_][A-Za-z0-9_.-]*)\1(\s*[:=]\s*)("[^"\n]*"|'[^'\n]*'|[^\s"'`,;&|})\]]+)/g,
    replace: (m, q, name, sep, value) => {
      if (!isSecretKey(name)) return m;
      const bare = value.replace(/^["']|["']$/g, "");
      if (bare.length < 3 || bare.startsWith("[REDACTED") || /^\$\{?[A-Za-z_]/.test(bare)) return m; // keep $VAR references
      const quote = /^["']/.test(value) ? value[0] : "";
      return `${q}${name}${q}${sep}${quote}${REDACTED}${quote}`;
    },
  },
];

export function redactString(input: string): string {
  let out = input;
  for (const p of PATTERNS) {
    p.re.lastIndex = 0;
    out = out.replace(p.re, p.replace as (substring: string, ...args: string[]) => string);
  }
  return out;
}

export interface RedactOptions {
  /** Strings longer than this are truncated (after redaction). Default 20000. */
  maxStringLength?: number;
  maxDepth?: number;
}

/** Returns a deep copy with secrets removed. Never mutates its input. */
export function redact<T>(value: T, opts: RedactOptions = {}): T {
  const max = opts.maxStringLength ?? 20_000;
  const maxDepth = opts.maxDepth ?? 40;
  const walk = (v: unknown, depth: number): unknown => {
    if (typeof v === "string") {
      const r = redactString(v);
      return r.length > max ? `${r.slice(0, max)}… [truncated ${r.length - max} chars]` : r;
    }
    if (v === null || typeof v !== "object") return v;
    if (depth > maxDepth) return "[too deep]";
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (isSecretKey(k) && val !== null && (typeof val === "string" || typeof val === "object")) {
        out[k] = typeof val === "string" && val.length === 0 ? "" : REDACTED;
      } else {
        out[k] = walk(val, depth + 1);
      }
    }
    return out;
  };
  return walk(value, 0) as T;
}
