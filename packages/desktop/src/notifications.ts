/** System notifications, with Approve / Deny / Open buttons where the OS supports them. */
import { Notification } from "electron";
import { platform } from "@agenters/core";

export class Notifier {
  private open = new Map<string, Notification>();

  constructor(private actions: { decide: (id: string, d: "allow" | "deny") => void; openSession: (sessionId?: string) => void; openRoute: (route: string) => void }) {}

  /** `route` (e.g. "/activity") opens that page on click instead of a session. */
  show(opts: { key: string; title: string; body: string; sessionId?: string; approvalId?: string; route?: string }): void {
    if (!Notification.isSupported()) return;
    const withActions = !!opts.approvalId && platform.notificationsSupportActions();
    const n = new Notification({
      title: opts.title,
      body: opts.body,
      silent: false,
      actions: withActions
        ? [
            { type: "button", text: "Approve" },
            { type: "button", text: "Deny" },
            { type: "button", text: "Open" },
          ]
        : [],
      closeButtonText: withActions ? "Dismiss" : undefined,
    });
    n.on("action", (_e, index) => {
      if (!opts.approvalId) return;
      if (index === 0) this.actions.decide(opts.approvalId, "allow");
      else if (index === 1) this.actions.decide(opts.approvalId, "deny");
      else this.actions.openSession(opts.sessionId);
    });
    n.on("click", () => (opts.route ? this.actions.openRoute(opts.route) : this.actions.openSession(opts.sessionId)));
    n.on("close", () => this.open.delete(opts.key));
    this.close(opts.key);
    this.open.set(opts.key, n);
    n.show();
  }

  close(key: string): void {
    this.open.get(key)?.close();
  }
}
