/* Streaming client for the Edinburgh ELM API (OpenAI-compatible). */
export const ELM_BASE = "https://elm.edina.ac.uk/api/v1";
export const MODEL = "Qwen/Qwen3.5-397B-A17B-FP8";

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/* chat() for core.js calling ELM directly with the visitor's own key. */
export function elmChat(apiKey, opts) {
  return makeChat(`${ELM_BASE}/chat/completions`, { Authorization: `Bearer ${apiKey}` }, opts);
}

/* chat() for core.js through the reltreeagent proxy, which holds the key.
   opts.extra() returns fields the proxy uses for logging
   ({conversation_id, store}). */
export function proxyChat(proxyBase, opts) {
  return makeChat(`${proxyBase.replace(/\/$/, "")}/chat/completions`, {}, opts);
}

/* Sends one streaming request and collects text deltas and tool-call fragments. */
function makeChat(url, authHeaders, { fetchImpl = globalThis.fetch.bind(globalThis), extra = () => ({}) } = {}) {
  return async function chat({ messages, tools, onText }) {
    const resp = await fetchImpl(url, {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        messages,
        tools,
        tool_choice: "auto",
        parallel_tool_calls: false,
        max_tokens: 2000,
        stream: true,
        // Qwen thinks before answering by default; off keeps the chat snappy.
        chat_template_kwargs: { enable_thinking: false },
        ...extra(),
      }),
    });
    if (!resp.ok) {
      let msg = await resp.text().catch(() => "");
      try { msg = JSON.parse(msg).error?.message ?? msg; } catch { /* plain text */ }
      throw new ApiError(resp.status, msg || resp.statusText);
    }

    let content = "";
    let finishReason = null;
    const calls = [];
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        let chunk;
        try { chunk = JSON.parse(data); } catch { continue; }
        if (chunk.error) throw new ApiError(500, chunk.error.message ?? "stream error");
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        const d = choice.delta ?? {};
        if (d.content) { content += d.content; onText(d.content); }
        for (const tc of d.tool_calls ?? []) {
          const c = (calls[tc.index ?? 0] ??= { id: "", name: "", arguments: "" });
          if (tc.id) c.id = tc.id;
          if (tc.function?.name) c.name += tc.function.name;
          if (tc.function?.arguments) c.arguments += tc.function.arguments;
        }
        if (choice.finish_reason) finishReason = choice.finish_reason;
      }
    }
    return { content, toolCalls: calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${i}` })), finishReason };
  };
}
