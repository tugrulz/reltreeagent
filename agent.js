/* Relationship advice agent: browser UI. The agent loop lives in core.js. */
import Anthropic from "https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.7.0/+esm";
import { createAgent } from "./core.js";

const KEY_STORE = "reltreeagent.apiKey";
const $ = (id) => document.getElementById(id);

const EXAMPLES = [
  ["Phone secrecy", "My boyfriend and I have been together three years. Lately he's always on his phone and gets defensive when I ask who he's texting. We used to be so close and now I feel like I'm living with a stranger. I don't know what to do."],
  ["Fighting since the new job", "My wife and I have two kids. Since I started a new job six months ago we argue about chores and money almost every day. I still love her, but every conversation turns into a fight and she says I don't listen."],
  ["On-and-off", "I (24F) have been seeing a guy for eight months. We've broken up and gotten back together four times. He says he's not ready for anything serious, but he gets jealous whenever I talk to other guys."],
];

let tree = null;
let client = null;
let agent = null;
let bubble = null;
let busy = false;

function newAgent() {
  agent = createAgent({
    Anthropic, client, tree,
    onText: (d) => { if (bubble) { bubble.textContent += d; scrollDown(); } },
    onChange: renderPanel,
  });
}

/* ─── Sending ──────────────────────────────────────────────────── */
async function send(text) {
  if (busy || !text.trim()) return;
  if (!client) { showKeyCard(); return; }
  setBusy(true);
  addBubble("user", text);
  $("examples").hidden = true;
  bubble = addBubble("agent", "");
  bubble.classList.add("typing");
  try {
    const { refused } = await agent.send(text);
    if (refused) bubble.textContent += "\n\n(Claude declined to respond to this. Try rephrasing.)";
  } catch (err) {
    bubble.textContent = "";
    if (err instanceof Anthropic.AuthenticationError) {
      forgetKey();
      addBubble("error", "That API key was rejected. Enter a valid key, then send your message again.");
      showKeyCard();
    } else if (err instanceof Anthropic.RateLimitError) {
      addBubble("error", "Rate limited by the API. Wait a moment and send again.");
    } else if (err instanceof Anthropic.APIError) {
      addBubble("error", `API error ${err.status ?? ""}: ${err.message}`);
    } else {
      addBubble("error", `Something went wrong: ${err.message}`);
    }
  } finally {
    bubble.classList.remove("typing");
    bubble.textContent = bubble.textContent.replace(/\n{3,}/g, "\n\n").trim();
    if (!bubble.textContent) bubble.remove();
    bubble = null;
    setBusy(false);
    $("input").focus();
  }
}

/* ─── UI ───────────────────────────────────────────────────────── */
function addBubble(kind, text) {
  const div = document.createElement("div");
  div.className = `msg ${kind}`;
  div.textContent = text;
  $("messages").appendChild(div);
  scrollDown();
  return div;
}
function scrollDown() { const m = $("messages"); m.scrollTop = m.scrollHeight; }
function setBusy(b) {
  busy = b;
  $("btn-send").disabled = b;
  $("btn-send").textContent = b ? "…" : "Send";
}

function renderPanel() {
  const s = agent.state;
  const n = agent.node(s.nodeId);
  const total = n.n_exit + n.n_repair;
  const pe = 100 * n.n_exit / total, pr = 100 - pe;
  $("bar-exit").style.width = `${pe}%`;
  $("bar-repair").style.width = `${pr}%`;
  $("pct-exit").textContent = `${pe.toFixed(1)}%`;
  $("pct-repair").textContent = `${pr.toFixed(1)}%`;
  $("samples-line").textContent = s.done
    ? `Leaf reached: ${n.pred_class} from ${total.toLocaleString()} similar posts`
    : `${total.toLocaleString()} posts match so far`;

  const ol = $("path");
  ol.innerHTML = "";
  if (!s.path.length) {
    const li = document.createElement("li");
    li.className = "path-empty";
    li.textContent = "Nothing yet. Answers appear here as the agent learns them.";
    ol.appendChild(li);
  }
  const srcText = { story: "from your story", asked: "you answered", judged: "judged silently" };
  for (const p of s.path) {
    const q = agent.node(p.nodeId);
    const li = document.createElement("li");
    li.className = p.branch;
    li.innerHTML = `<div class="q"></div><div class="a"><span class="tag ans"></span><span class="lbl"></span><span class="tag src"></span></div><div class="ev"></div>`;
    li.querySelector(".q").textContent = q.question;
    const tag = li.querySelector(".ans");
    tag.classList.add(p.branch);
    tag.textContent = p.answer === "unknown" ? "NOT STATED" : p.answer.toUpperCase();
    li.querySelector(".lbl").textContent = agent.answerLabel(p);
    li.querySelector(".src").textContent = srcText[p.source];
    li.querySelector(".ev").textContent = p.evidence ? `“${p.evidence}”` : "";
    ol.appendChild(li);
  }

  const next = $("next");
  if (s.done) {
    next.innerHTML = "<b>Walk complete.</b> The agent now advises from this leaf.";
  } else {
    next.innerHTML = "Next to find out: <b></b> <span></span>";
    next.querySelector("b").textContent = n.question;
    next.querySelector("span").textContent = n.kind === "judge" ? "(judged from what you've said)" : "(asked if not already clear)";
  }

  $("eight-card").hidden = !s.done;
  if (s.done) {
    const box = $("eight");
    box.innerHTML = "";
    for (const side of ["EXIT", "REPAIR"]) {
      for (const lbl of tree.advice_labels[side]) {
        const pct = n.eight_class_pct[lbl] ?? 0;
        const row = document.createElement("div");
        row.className = `eight-row ${side.toLowerCase()}`;
        row.innerHTML = `<div class="eight-top"><span></span><b></b></div><div class="eight-bar"><div></div></div>`;
        row.querySelector("span").textContent = lbl;
        row.querySelector("b").textContent = `${pct.toFixed(1)}% · n=${n.eight_class[lbl] ?? 0}`;
        row.querySelector(".eight-bar > div").style.width = `${pct}%`;
        box.appendChild(row);
      }
    }
  }
}

function greet() {
  addBubble("agent", "Hi. I'm here to listen. Tell me what's going on in your relationship, as much or as little as you like, and I'll ask a few questions before I share any advice.");
}

function reset() {
  if (busy) return;
  newAgent();
  $("messages").innerHTML = "";
  $("examples").hidden = false;
  greet();
  renderPanel();
}

/* ─── API key ──────────────────────────────────────────────────── */
function loadKey() { try { return localStorage.getItem(KEY_STORE); } catch { return null; } }
function forgetKey() {
  client = null;
  try { localStorage.removeItem(KEY_STORE); } catch { /* storage unavailable */ }
}
function useKey(key) {
  client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
  // Keep the conversation and tree state; only the client changes.
  const old = agent?.state;
  newAgent();
  if (old) Object.assign(agent.state, old);
  $("key-card").hidden = true;
}
function showKeyCard() { $("key-card").hidden = false; $("key-input").focus(); }

$("key-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const key = $("key-input").value.trim();
  if (!key) return;
  if ($("key-remember").checked) { try { localStorage.setItem(KEY_STORE, key); } catch { /* ignore */ } }
  $("key-input").value = "";
  useKey(key);
  $("input").focus();
});

/* ─── Wiring ───────────────────────────────────────────────────── */
$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("input").value;
  $("input").value = "";
  send(text);
});
$("input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("composer").requestSubmit(); }
});
$("btn-reset").addEventListener("click", reset);
$("btn-toggle-panel").addEventListener("click", () => {
  const hidden = $("layout").classList.toggle("panel-hidden");
  $("btn-toggle-panel").textContent = hidden ? "Show tree" : "Hide tree";
});
for (const [label, story] of EXAMPLES) {
  const b = document.createElement("button");
  b.className = "chip";
  b.type = "button";
  b.textContent = label;
  b.title = story;
  b.addEventListener("click", () => { $("input").value = story; $("input").focus(); });
  $("examples").appendChild(b);
}

async function boot() {
  const resp = await fetch("tree.json");
  if (!resp.ok) throw new Error(`tree.json: HTTP ${resp.status}`);
  tree = await resp.json();
  newAgent();
  const saved = loadKey();
  if (saved) useKey(saved); else showKeyCard();
  greet();
  renderPanel();
}
boot().catch((err) => addBubble("error", `Could not load the tree: ${err.message}`));
