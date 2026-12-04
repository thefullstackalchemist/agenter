/**
 * The harness model through LangChain: ChatOpenAI speaks the OpenAI-compatible API that both OpenRouter and
 * Ollama serve, and binds our LangChain tools to it. The conversation is kept in our own small format
 * (saved to disk, shown in the UI) and turned into LangChain messages for each call.
 */
import crypto from "node:crypto";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { ChatOpenAI } from "@langchain/openai";

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface LlmMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface Provider {
  baseUrl: string;
  key?: string;
  model: string;
}

const TIMEOUT_MS = 180_000;

// LangChain can trace runs to LangSmith (a cloud service) when these are set in the environment. Agenters
// sends nothing to any cloud on its own, so tracing stays off whatever the user's shell exports.
for (const v of ["LANGSMITH_TRACING", "LANGSMITH_TRACING_V2", "LANGCHAIN_TRACING", "LANGCHAIN_TRACING_V2"]) process.env[v] = "false";

function toLangChain(m: LlmMessage): BaseMessage {
  switch (m.role) {
    case "system":
      return new SystemMessage(m.content ?? "");
    case "user":
      return new HumanMessage(m.content ?? "");
    case "tool":
      return new ToolMessage({ content: m.content ?? "", tool_call_id: m.tool_call_id ?? "" });
    case "assistant":
      return new AIMessage({ content: m.content ?? "", tool_calls: (m.tool_calls ?? []).map((c) => ({ ...c, type: "tool_call" as const })) });
  }
}

/** One step of the model: an answer, or tool calls to run. */
export async function complete(p: Provider, messages: LlmMessage[], tools: StructuredToolInterface[], signal?: AbortSignal): Promise<LlmMessage> {
  const model = new ChatOpenAI({
    model: p.model,
    // Ollama needs no key, but the OpenAI client insists on one.
    apiKey: p.key || "local",
    temperature: 0,
    maxRetries: 1,
    timeout: TIMEOUT_MS,
    configuration: { baseURL: p.baseUrl },
  });
  const reply = await model.bindTools(tools).invoke(messages.map(toLangChain), { signal });
  const text = typeof reply.content === "string" ? reply.content : reply.content.map((c) => ("text" in c && typeof c.text === "string" ? c.text : "")).join("");
  // Reasoning models (qwen3, deepseek) may put their thinking inline; it isn't part of the answer.
  const content = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const calls = (reply.tool_calls ?? []).map((c) => ({ id: c.id || `call_${crypto.randomUUID().slice(0, 8)}`, name: c.name, args: c.args }));
  return { role: "assistant", content: content || null, tool_calls: calls.length ? calls : undefined };
}
