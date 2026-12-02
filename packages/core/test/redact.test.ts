import { describe, expect, it } from "vitest";
import { REDACTED, isSecretKey, redact, redactString } from "../src/redact.js";

describe("isSecretKey", () => {
  it.each(["password", "OPENAI_API_KEY", "apiKey", "x-api-key", "accessToken", "GITHUB_TOKEN", "client_secret", "Authorization", "AWS_SECRET_ACCESS_KEY", "db_passwd", "privateKey"])(
    "flags %s",
    (k) => expect(isSecretKey(k)).toBe(true),
  );
  it.each(["max_tokens", "context_tokens", "author", "tool_use_id", "session_id", "notification_type", "keyboard", "monkey", "file_path"])(
    "does not flag %s",
    (k) => expect(isSecretKey(k)).toBe(false),
  );
});

describe("redactString", () => {
  const cases: Array<[string, string]> = [
    ["anthropic", "key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789"],
    ["openai", "OPENAI=sk-proj-abcdefghijklmnopqrstuvwxyz12345"],
    ["github classic", "token ghp_abcdefghijklmnopqrstuvwxyz0123456789"],
    ["github fine-grained", "github_pat_11ABCDEFG0123456789_abcdefghijklmnop"],
    ["aws", "AKIAIOSFODNN7EXAMPLE"],
    ["slack", "xoxb-123456789012-abcdefghijkl"],
    ["google", "AIzaSyA-1234567890abcdefghijklmnopqrstu"],
    ["stripe", "sk_live_abcdefghijklmnop1234"],
    ["jwt", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"],
  ];
  it.each(cases)("removes %s tokens", (_name, input) => {
    const out = redactString(input);
    expect(out).toContain(REDACTED);
    expect(out).not.toMatch(/abcdefghijklmnop|IOSFODNN7|dozjgNry|1234567890abcdef/);
  });

  it("redacts PEM private keys", () => {
    const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----";
    expect(redactString(`x\n${pem}\ny`)).toBe(`x\n${REDACTED}\ny`);
  });

  it("redacts bearer headers and URL credentials", () => {
    expect(redactString('curl -H "Authorization: Bearer abc123def456ghi" https://api.x')).not.toContain("abc123def456ghi");
    expect(redactString("postgres://admin:hunter22@db.local:5432/app")).toBe(`postgres://admin:${REDACTED}@db.local:5432/app`);
  });

  it("redacts secret-named assignments in shell, dotenv and JSON text", () => {
    expect(redactString("export STRIPE_SECRET=whsec_live_value && npm start")).toBe(`export STRIPE_SECRET=${REDACTED} && npm start`);
    expect(redactString("DB_PASSWORD=supersecret\nPORT=3000")).toBe(`DB_PASSWORD=${REDACTED}\nPORT=3000`);
    expect(redactString('{"password": "hunter2!", "user": "bob"}')).toBe(`{"password": "${REDACTED}", "user": "bob"}`);
    expect(redactString("mysql --password=hunter22 -u root")).toBe(`mysql --password=${REDACTED} -u root`);
  });

  it("leaves ordinary text and $VAR references alone", () => {
    const s = "npm test -- --max_tokens=100 && echo $GITHUB_TOKEN && TOKEN=${TOKEN}";
    expect(redactString("max_tokens: 4096, path=/usr/bin")).toBe("max_tokens: 4096, path=/usr/bin");
    expect(redactString(s)).toBe(s);
    expect(redactString("git commit -m 'fix the key lookup'")).toBe("git commit -m 'fix the key lookup'");
  });
});

describe("redact (deep)", () => {
  it("replaces values under secret keys and scans nested strings, without mutating input", () => {
    const input = {
      tool_input: { command: "curl -u me:pw https://x", env: { API_KEY: "abc123", HOME: "/Users/me" } },
      headers: { Authorization: "Bearer zzzzzzzzzzzz", accept: "json" },
      list: ["ghp_abcdefghijklmnopqrstuvwxyz0123456789", 3, null],
      context_tokens: 1200,
      credentials: { user: "a", pass: "b" },
    };
    const snapshot = JSON.stringify(input);
    const out = redact(input);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(out.tool_input.env.API_KEY).toBe(REDACTED);
    expect(out.tool_input.env.HOME).toBe("/Users/me");
    expect(out.headers.Authorization).toBe(REDACTED);
    expect(out.headers.accept).toBe("json");
    expect(out.list[0]).toBe(REDACTED);
    expect(out.context_tokens).toBe(1200);
    expect(out.credentials).toBe(REDACTED);
  });

  it("truncates very long strings", () => {
    const out = redact({ big: "a".repeat(50) }, { maxStringLength: 10 });
    expect(out.big).toMatch(/^a{10}… \[truncated 40 chars\]$/);
  });
});
