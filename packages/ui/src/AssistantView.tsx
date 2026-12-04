import { useCallback, useEffect, useRef, useState } from "react";
import { ASSISTANT_ID, type AssistantStatus } from "@agenters/shared";
import type { Api, Approval, ChatMessage } from "./api";
import { ApprovalCard } from "./chat/ApprovalCard";
import { Composer } from "./chat/Composer";
import { Transcript } from "./chat/Transcript";
import { HubLogo } from "./components/HubLogo";

export const goAssistant = () => (location.hash = "/agenters");

type State = AssistantStatus & { messages: ChatMessage[] };

/** The assistant's state, live. Used by its page and its pinned row. */
export function useAssistant(api: Api): State | null {
  const [state, setState] = useState<State | null>(null);
  const load = useCallback(() => void api.assistant().then(setState, () => {}), [api]);
  useEffect(() => {
    load();
    return api.subscribe((t) => t === "assistant" && load());
  }, [api, load]);
  return state;
}

/** Chat with Agenters itself, in the same chat window as the agents. */
export function AssistantView({ api }: { api: Api }) {
  const state = useAssistant(api);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const load = () => void api.approvals(ASSISTANT_ID).then(setApprovals, () => {});
    load();
    return api.subscribe((t) => t.startsWith("approval") && load());
  }, [api]);
  useEffect(() => bottom.current?.scrollIntoView({ block: "end" }), [state?.messages.length, state?.activity, approvals.length]);

  if (!state) return <article className="detail"><div className="empty">Loading…</div></article>;
  const busy = state.busy;
  return (
    <div className="chat assistant-chat">
      <header className="assistant-head">
        <HubLogo className="assistant-logo" />
        <div>
          <strong>Agenters</strong>
          <small className="muted">{state.configured ? `Harness model: ${state.model}` : "No harness model yet"}</small>
        </div>
        {state.messages.length > 0 && (
          <button className="ghost" disabled={busy} onClick={() => api.clearAssistant().catch((e: Error) => setError(e.message))}>
            Clear
          </button>
        )}
      </header>
      <div className="chat-scroll">
        {!state.configured ? (
          <div className="empty">
            <p>
              <strong>Pick a harness model first.</strong> Agenters answers through it: Ollama keeps everything on this machine.
            </p>
            <button className="primary" onClick={() => (location.hash = "/settings")}>
              Open Settings
            </button>
          </div>
        ) : state.messages.length === 0 ? (
          <div className="empty">
            <p>
              Ask about your chats, start agents or ask a scout. For example: <em>“what's waiting for me?”</em>, <em>“start an agent in bloom to fix the header”</em>, <em>“tell the login chat to add tests”</em>.
            </p>
            <p className="muted small">Starting or messaging a chat asks you to approve it first. ⌘K opens this from anywhere in the app.</p>
          </div>
        ) : (
          <Transcript messages={state.messages} busy={busy} />
        )}
        {busy && state.activity && (
          <div className="chat-working">
            <span className="spinner" aria-hidden="true" /> {state.activity}
          </div>
        )}
        {approvals.map((a) => (
          <ApprovalCard key={a.id} a={a} api={api} />
        ))}
        {(error || state.error) && <div className="chat-error">{error ?? state.error}</div>}
        <div ref={bottom} />
      </div>
      {state.configured && (
        <Composer
          busy={busy}
          autoFocus
          draftKey={ASSISTANT_ID}
          placeholder="Ask Agenters…"
          onStop={() => void api.stopAssistant()}
          onSend={async (text) => {
            setError(null);
            try {
              await api.askAssistant(text);
            } catch (e) {
              setError((e as Error).message);
              throw e;
            }
          }}
        />
      )}
    </div>
  );
}
