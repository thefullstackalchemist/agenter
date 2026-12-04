/**
 * Where Agenters keeps secrets (API keys, connection strings).
 * macOS: the login Keychain, through the `security` tool. Values travel on stdin (`security -i`, hex-encoded),
 * never on the command line, so they don't show up in the process list.
 * Elsewhere (for now): a JSON file only the user can read (mode 0600).
 * AGENTERS_SECRETS=file forces the file store (tests, portable installs).
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isMac, isWindows, privateFileMode } from "./index.js";

export interface SecretStore {
  readonly kind: "keychain" | "file";
  get(account: string): string | undefined;
  set(account: string, value: string): void;
  delete(account: string): void;
}

const SERVICE = "Agenters";
// `security find-generic-password -w` prints values with non-printable characters (newlines, …) as hex, which
// can't be told apart from a value that is itself hex. So values are stored base64-encoded with a prefix.
const PREFIX = "b64:";
const encode = (v: string) => PREFIX + Buffer.from(v, "utf8").toString("base64");
const decode = (v: string) => (v.startsWith(PREFIX) ? Buffer.from(v.slice(PREFIX.length), "base64").toString("utf8") : v);
const ACCOUNT_RE = /^[A-Za-z0-9:._-]{1,200}$/;

function checkAccount(account: string) {
  if (!ACCOUNT_RE.test(account)) throw new Error(`invalid secret name: ${account}`);
}

class KeychainStore implements SecretStore {
  readonly kind = "keychain" as const;
  get(account: string) {
    checkAccount(account);
    try {
      return decode(execFileSync("security", ["find-generic-password", "-s", SERVICE, "-a", account, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }).replace(/\n$/, ""));
    } catch {
      return undefined;
    }
  }
  set(account: string, value: string) {
    checkAccount(account);
    const hex = Buffer.from(encode(value), "utf8").toString("hex");
    const r = spawnSync("security", ["-i"], { input: `add-generic-password -U -s ${SERVICE} -a ${account} -X ${hex}\n`, encoding: "utf8", timeout: 10_000 });
    if (r.status !== 0 || /error/i.test(r.stderr ?? "")) throw new Error(`could not save to the Keychain: ${(r.stderr || r.stdout || "").trim() || `exit ${r.status}`}`);
  }
  delete(account: string) {
    checkAccount(account);
    spawnSync("security", ["delete-generic-password", "-s", SERVICE, "-a", account], { stdio: "ignore", timeout: 10_000 });
  }
}

class FileStore implements SecretStore {
  readonly kind = "file" as const;
  constructor(private file: string) {}
  private read(): Record<string, string> {
    try {
      const v = JSON.parse(fs.readFileSync(this.file, "utf8"));
      return v && typeof v === "object" ? v : {};
    } catch {
      return {};
    }
  }
  private write(all: Record<string, string>) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: privateFileMode() });
    fs.renameSync(tmp, this.file);
  }
  get(account: string) {
    checkAccount(account);
    return this.read()[account];
  }
  set(account: string, value: string) {
    checkAccount(account);
    this.write({ ...this.read(), [account]: value });
  }
  delete(account: string) {
    checkAccount(account);
    const all = this.read();
    if (!(account in all)) return;
    delete all[account];
    this.write(all);
  }
}

/** The keychain on macOS, otherwise a private file at `fallbackFile`. */
export function createSecretStore(fallbackFile: string): SecretStore {
  if (process.env.AGENTERS_SECRETS !== "file" && isMac()) return new KeychainStore();
  return new FileStore(fallbackFile);
}
