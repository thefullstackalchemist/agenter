/** One OpenAI-compatible chat completion with tools (OpenRouter and Ollama both speak it). */

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface LlmMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export async function complete(p: { baseUrl: string; key?: string; model: string }, messages: LlmMessage[], tools: ToolSpec[], signal?: AbortSignal, timeoutMs = 180_000): Promise<LlmMessage> {
  const r = await fetch(`${p.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(p.key ? { authorization: `Bearer ${p.key}` } : {}) },
    body: JSON.stringify({ model: p.model, messages, tools, temperature: 0, stream: false }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
  });
  const body = (await r.json().catch(() => null)) as { choices?: { message?: LlmMessage }[]; error?: { message?: string } | string } | null;
  if (!r.ok) throw new Error(`The model answered HTTP ${r.status}${body?.error ? `: ${typeof body.error === "string" ? body.error : body.error.message}` : ""}`);
  const m = body?.choices?.[0]?.message;
  if (!m) throw new Error("The model sent no message.");
  // Reasoning models (qwen3, deepseek) may put their thinking inline; it isn't part of the answer.
  const content = typeof m.content === "string" ? m.content.replace(/<think>[\s\S]*?<\/think>/g, "").trim() : null;
  return { role: "assistant", content: content || null, tool_calls: m.tool_calls?.length ? m.tool_calls : undefined };
}
