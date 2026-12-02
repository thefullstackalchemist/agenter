/** "just now", "5m ago", "3h ago", "2d ago", then a date. */
export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d}d ago` : new Date(iso).toLocaleDateString();
}

/** Stopwatch text: "0:42", "12:05", "1:02:09". */
export function stopwatch(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Last path segment of a folder ("/code/app/" → "app"), for both / and \ separators. */
export function baseName(dir: string | null | undefined): string {
  if (!dir) return "";
  return dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || dir;
}

/** "~/code/app" style display for paths under a home folder. */
export function shortPath(p: string | null | undefined): string {
  if (!p) return "—";
  return p.replace(/^\/Users\/[^/]+|^\/home\/[^/]+|^[A-Z]:[\\/]Users[\\/][^\\/]+/i, "~");
}

/** Stable 0–359 hue for a string (project colours). */
export function hueOf(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}
