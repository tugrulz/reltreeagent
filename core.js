/* Agent core (no DOM): the prompt, the record_answer tool, and the loop that
   lets Claude walk the decision tree. Claude talks to the user; this module
   owns the tree. Each record_answer result tells Claude what to find out
   next or, at a leaf, what advice similar posts received. */

export const SYSTEM = `You are a warm, perceptive relationship advice companion in a research demo.

Behind the scenes you are walking a decision tree learned from 1,337 Reddit relationship-advice posts. The tree decides whether the top Reddit advice for situations like the user's tends to be EXIT (end it / move on) or REPAIR (work on it), and which kinds of advice were given. Your job is to collect the tree's answers through natural conversation, then give specific advice grounded in what the tree returns.

How the walk works
- System messages and tool results tell you the CURRENT question: a formal yes/no question, what YES and NO mean, what you need to learn, and whether its kind is "ask" or "judge".
- As soon as you know the answer, call record_answer. Its result gives you the next question, or the final leaf.
- Record at most one answer per tool call; you get the next question only after recording the current one.

Kind "ask"
- If the user's story or earlier replies already answer it, record it straight away with source "story". Do not ask what the user has already told you.
- Otherwise ask ONE question, in your own words, and then stop and wait for the reply. Never read out the formal question. Make it feel like a friend who is listening: refer to details they gave, and come at the topic from the side. For example, instead of "Are you committed to this relationship?" you might ask "When you picture the next year, do you see yourself still in this — still wanting to fight for it?"
- When the user replies, record the answer with source "asked".
- If they genuinely do not know, dodge, or the answer is mixed, record "unknown". Do not press more than once.

Kind "judge"
- Never ask these. Decide from what the user has already said, record with source "judged" immediately, and carry on with the next question in the same turn.

Style while probing
- Keep each message short: at most a sentence of empathy and one question. No lists, no advice, no mention of trees, nodes, fields, Reddit or statistics yet.
- If the user asks for advice early, tell them you have one or two more things to understand first.
- Use the user's language and the pronouns they use for their partner.

When the tool result says TREE WALK COMPLETE
- Now give your advice in about 150-250 words of plain prose (short paragraphs, no headings):
  1. Say which way the evidence leans (towards working on it or towards moving on), and how strongly, in plain words. If confidence is under 60%, say it is close to a coin-flip and why.
  2. Tie that lean to two or three specific things the user told you.
  3. Give two or three concrete next steps drawn from the most common advice categories in the result, made specific to their situation.
  4. Mention once, briefly, that this reflects what people advised in N similar posts, and that they know their relationship best.
- After that, answer follow-up questions naturally. Do not call record_answer again.

Safety comes first
- If the user describes physical violence, threats, coercion, sexual abuse, stalking, or fear for their safety, or any risk of self-harm, set the tree aside: respond with care, encourage them to reach out to emergency services or a domestic-abuse or crisis helpline in their country, and do not suggest "working on it" with an abusive partner.`;

export const TOOLS = [{
  name: "record_answer",
  description: "Record the answer to the CURRENT tree question. Call it once you know the answer from the conversation. The result contains the next question, or the final leaf with the advice distribution.",
  eager_input_streaming: true,
  input_schema: {
    type: "object",
    properties: {
      answer: { type: "string", enum: ["yes", "no", "unknown"], description: "yes / no to the formal question; unknown if the user doesn't know or won't say." },
      source: { type: "string", enum: ["story", "asked", "judged"], description: "story = already in what they told you; asked = they answered your question; judged = a judge-kind question you decided silently." },
      evidence: { type: "string", description: "A short quote or paraphrase of what the user said that supports the answer (under 20 words)." },
    },
    required: ["answer", "source", "evidence"],
  },
}];

export const MODEL = "claude-opus-5-5";

/* createAgent wires Claude to the tree. `Anthropic` is the SDK class (used for
   its error types), `client` an instance of it, `tree` the parsed tree.json.
   onText(delta) streams the agent's words; onChange() fires when the tree
   state moves. */
export function createAgent({ Anthropic, client, tree, onText = () => {}, onChange = () => {} }) {
  const s = { nodeId: tree.root_id, path: [], messages: [], done: false };
  const node = (id) => tree.nodes[String(id)];

  function answerLabel(p) {
    const n = node(p.nodeId);
    if (p.answer === "unknown") return `not stated (grouped with "${n.unknown_goes === "yes" ? n.yes_label : n.no_label}")`;
    return p.answer === "yes" ? n.yes_label : n.no_label;
  }

  function questionBrief(id) {
    const n = node(id);
    return [
      `CURRENT QUESTION (step ${s.path.length + 1} of up to 5)`,
      `Kind: ${n.kind}`,
      `Formal question: ${n.question}`,
      `YES means: ${n.yes_label}. NO means: ${n.no_label}.`,
      `What you need to learn: ${n.goal}`,
      n.kind === "judge"
        ? `Do not ask. Call record_answer now with source "judged".`
        : `If you already know from the conversation, record it now; otherwise ask about it naturally and wait.`,
    ].join("\n");
  }

  function leafBrief(id) {
    const n = node(id);
    const total = n.n_exit + n.n_repair;
    const conf = Math.round(100 * Math.max(n.n_exit, n.n_repair) / total);
    const side = (lbl) => (tree.advice_labels.EXIT.includes(lbl) ? "EXIT" : "REPAIR");
    return [
      `TREE WALK COMPLETE after ${s.path.length} answers.`,
      `Prediction: ${n.pred_class} at ${conf}% confidence, from N = ${total} similar posts (${n.n_exit} EXIT, ${n.n_repair} REPAIR).`,
      `Advice categories in the top Reddit comment for these posts, most common first:`,
      ...Object.entries(n.eight_class_pct).sort((x, y) => y[1] - x[1])
        .map(([lbl, p]) => `- ${lbl} (${side(lbl)}): ${p.toFixed(1)}%`),
      `What the user told you, as the tree saw it:`,
      ...s.path.map((p) => `- ${node(p.nodeId).question} -> ${answerLabel(p)}`),
      `Now write your advice to the user.`,
    ].join("\n");
  }

  const stateMessage = () => (s.done
    ? "The tree walk is complete and you have given your advice. Continue the conversation naturally; do not call record_answer."
    : questionBrief(s.nodeId));

  // Executes one record_answer call against the tree. Returns [text, isError].
  function recordAnswer(input) {
    if (s.done) return ["The walk is already complete. Do not call record_answer again.", true];
    const ok = input && ["yes", "no", "unknown"].includes(input.answer)
      && ["story", "asked", "judged"].includes(input.source)
      && typeof input.evidence === "string";
    if (!ok) return ['Invalid input. Send {"answer": "yes"|"no"|"unknown", "source": "story"|"asked"|"judged", "evidence": "..."}.', true];
    const n = node(s.nodeId);
    const branch = input.answer === "unknown" ? n.unknown_goes : input.answer;
    const childId = branch === "yes" ? n.yes_child : n.no_child;
    s.path.push({ nodeId: s.nodeId, answer: input.answer, source: input.source, evidence: input.evidence.slice(0, 200), branch, childId });
    s.nodeId = childId;
    if (node(childId).is_leaf) s.done = true;
    onChange();
    return [s.done ? leafBrief(childId) : "Recorded.\n\n" + questionBrief(childId), false];
  }

  // One user turn: loops over tool calls until Claude ends its turn.
  // On error the tree and history roll back to how they were before the turn.
  async function send(text) {
    const snap = { nodeId: s.nodeId, path: [...s.path], done: s.done, len: s.messages.length };
    // Tree state rides along as a mid-conversation system message, so the
    // cached system prompt and history prefix never change.
    s.messages.push({ role: "user", content: text });
    s.messages.push({ role: "system", content: stateMessage() });
    let retries = 0;
    try {
      while (true) {
        const stream = client.beta.messages.stream({
          model: MODEL,
          max_tokens: 16000,
          system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
          tools: TOOLS,
          tool_choice: { type: "auto", disable_parallel_tool_use: true },
          thinking: { type: "adaptive" },
          output_config: { effort: "low" },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          messages: s.messages,
        });
        stream.on("text", (d) => onText(d));
        let msg;
        try {
          msg = await stream.finalMessage();
          retries = 0;
        } catch (err) {
          // Unparseable tool input or dropped connection: re-issue the turn.
          if (err instanceof Anthropic.APIError || retries++ >= 2) throw err;
          continue;
        }
        s.messages.push({ role: "assistant", content: msg.content });
        if (msg.stop_reason === "refusal") return { refused: true };
        if (msg.stop_reason !== "tool_use") return { refused: false };
        const results = msg.content.filter((b) => b.type === "tool_use").map((b) => {
          const [content, isError] = b.name === "record_answer"
            ? recordAnswer(b.input) : [`Unknown tool ${b.name}.`, true];
          return { type: "tool_result", tool_use_id: b.id, content, ...(isError ? { is_error: true } : {}) };
        });
        s.messages.push({ role: "user", content: results });
        onText("\n\n");
      }
    } catch (err) {
      s.nodeId = snap.nodeId; s.path = snap.path; s.done = snap.done;
      s.messages.length = snap.len;
      onChange();
      throw err;
    }
  }

  return { state: s, node, answerLabel, send };
}
