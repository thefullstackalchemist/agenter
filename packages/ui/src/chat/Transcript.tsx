import { useMemo } from "react";
import type { ChatMessage } from "../api";
import { Markdown } from "../markdown";
import { Message } from "./Message";
import { resultsById, toItems } from "./model";
import { Steps } from "./Steps";

/** A conversation's messages: text, and tool calls grouped into steps. Shared by agent chats and the Agenters assistant. */
export function Transcript({ messages, busy }: { messages: ChatMessage[]; busy: boolean }) {
  const results = useMemo(() => resultsById(messages), [messages]);
  const items = useMemo(() => toItems(messages), [messages]);
  return (
    <>
      {items.map((it, n) =>
        it.kind === "msg" ? (
          <Message key={it.m.id} m={it.m} results={results} />
        ) : it.kind === "text" ? (
          <div key={it.key} className="msg assistant">
            <Markdown text={it.text} />
          </div>
        ) : (
          <Steps key={it.key} tools={it.tools} thinking={it.thinking} results={results} live={busy && n === items.length - 1} />
        ),
      )}
    </>
  );
}
