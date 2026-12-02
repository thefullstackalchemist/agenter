// Display helpers. The ones shared with the daemon and the desktop app live in @agenters/shared.
export { timeAgo, shortPath, baseName, stopwatch } from "@agenters/shared";

export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const dateTime = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
