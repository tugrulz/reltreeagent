/* Relationship advice agent: browser UI. The agent loop lives in core.js. */
import { createAgent, MAX_USER_TURNS } from "./core.js?v=4";
import { elmChat, proxyChat, ApiError } from "./elm.js?v=4";

// The proxy holds the ELM key, so visitors need none. Set to "" to make the
// page ask each visitor for their own ELM key instead.
const PROXY_URL = "https://reltreeagent-proxy.reltreeagent-proxy.workers.dev";

const KEY_STORE = "reltreeagent.elmKey";
const $ = (id) => document.getElementById(id);

const EXAMPLES = [
  ["Phone secrecy", "My boyfriend and I have been together three years. Lately he's always on his phone and gets defensive when I ask who he's texting. We used to be so close and now I feel like I'm living with a stranger. I don't know what to do."],
  ["Fighting since the new job", "My wife and I have two kids. Since I started a new job six months ago we argue about chores and money almost every day. I still love her, but every conversation turns into a fight and she says I don't listen."],
  ["On-and-off", "I (24F) have been seeing a guy for eight months. We've broken up and gotten back together four times. He says he's not ready for anything serious, but he gets jealous whenever I talk to other guys."],
];

let tree = null;
let chat = null;
let agent = null;
let bubble = null;
let busy = false;
let mode = "chat";                                  // "chat" | "tree"
let walk = { nodeId: 0, path: [], done: false };    // tree-mode state
let conversationId = newId();

function newId() {
  return crypto.randomUUID ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
}

function newAgent() {
  agent = createAgent({
    chat, tree,
    onText: (d) => { if (bubble) { bubble.textContent += d; scrollDown(); } },
    onChange: renderPanel,
  });
}

/* ─── Sending ──────────────────────────────────────────────────── */
async function send(text) {
  if (busy || !text.trim()) return;
  if (!chat) { showKeyCard(); return; }
  if (agent.userTurns() >= MAX_USER_TURNS) { limitReached(); return; }
  setBusy(true);
  addBubble("user", text);
  $("examples").hidden = true;
  bubble = addBubble("agent", "");
  bubble.classList.add("typing");
  try {
    await agent.send(text);
  } catch (err) {
    bubble.textContent = "";
    if (PROXY_URL && err instanceof ApiError) {
      // The proxy's messages (limits, too long, ...) are written for visitors.
      addBubble("error", err.message);
    } else if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      forgetKey();
      addBubble("error", "ELM rejected that key. Enter a valid ELM API key, then send your message again.");
      showKeyCard();
    } else if (err instanceof ApiError && err.status === 429) {
      addBubble("error", "ELM is rate limiting requests. Wait a moment and send again.");
    } else if (err instanceof ApiError) {
      addBubble("error", `ELM error ${err.status}: ${err.message}`);
    } else {
      addBubble("error", `Something went wrong: ${err.message}`);
    }
  } finally {
    bubble.classList.remove("typing");
    bubble.textContent = bubble.textContent.replace(/\*\*/g, "").replace(/\n{3,}/g, "\n\n").trim();
    if (!bubble.textContent) bubble.remove();
    bubble = null;
    setBusy(false);
    if (agent.userTurns() >= MAX_USER_TURNS) limitReached();
    else $("input").focus();
  }
}

function limitReached() {
  if (!$("composer").classList.contains("locked")) {
    addBubble("error", `This conversation has reached its limit of ${MAX_USER_TURNS} messages. Press "New conversation" to start again.`);
  }
  $("composer").classList.add("locked");
  $("input").disabled = true;
  $("btn-send").disabled = true;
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
  $("btn-send").disabled = b || $("composer").classList.contains("locked");
  $("btn-send").textContent = b ? "…" : "Send";
}

function renderPanel() {
  const s = mode === "tree" ? walk : agent.state;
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
  const srcText = { story: "from your story", asked: "you answered", judged: "judged silently", tree: "you clicked" };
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
    next.innerHTML = mode === "tree"
      ? "<b>Walk complete.</b> See the advice breakdown below."
      : "<b>Walk complete.</b> The agent now advises from this leaf.";
  } else {
    next.innerHTML = "Next to find out: <b></b> <span></span>";
    next.querySelector("b").textContent = n.question;
    next.querySelector("span").textContent = mode === "tree" ? ""
      : n.kind === "judge" ? "(judged from what you've said)" : "(asked if not already clear)";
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

/* ─── Tree mode ────────────────────────────────────────────────── */
function treeAnswer(answer) {
  const n = tree.nodes[String(walk.nodeId)];
  if (!n || n.is_leaf) return;
  const childId = answer === "yes" ? n.yes_child : n.no_child;
  walk.path.push({ nodeId: walk.nodeId, answer, branch: answer, source: "tree", evidence: "", childId });
  walk.nodeId = childId;
  walk.done = !!tree.nodes[String(childId)].is_leaf;
  renderTree();
}
function treeUndo() {
  const last = walk.path.pop();
  if (!last) return;
  walk.nodeId = last.nodeId;
  walk.done = false;
  renderTree();
}
function treeRestart() {
  walk = { nodeId: tree.root_id, path: [], done: false };
  renderTree();
}

function renderTree() {
  const n = tree.nodes[String(walk.nodeId)];
  $("tree-ask").hidden = walk.done;
  $("tree-result").hidden = !walk.done;
  $("tree-undo").disabled = !walk.path.length;
  if (!walk.done) {
    $("tree-progress").textContent = `Question ${walk.path.length + 1} of up to 5`;
    $("tree-question").textContent = n.question;
    $("tree-yes-hint").textContent = n.yes_label;
    $("tree-no-hint").textContent = n.no_label;
  } else {
    const total = n.n_exit + n.n_repair;
    const conf = Math.round(100 * Math.max(n.n_exit, n.n_repair) / total);
    const top = Object.entries(n.eight_class_pct).sort((a, b) => b[1] - a[1]).slice(0, 3);
    const box = $("tree-result");
    box.innerHTML = `<div class="tree-result-title"></div><ol></ol><p></p>`;
    box.querySelector(".tree-result-title").innerHTML =
      `The tree predicts <span class="${n.pred_class}">${n.pred_class === "EXIT" ? "EXIT (move on)" : "REPAIR (work on it)"}</span> at ${conf}% confidence, from ${total.toLocaleString()} similar posts.`;
    const ol = box.querySelector("ol");
    for (const [lbl, pct] of top) {
      const li = document.createElement("li");
      li.textContent = `${lbl}: ${pct.toFixed(1)}%`;
      ol.appendChild(li);
    }
    const p = box.querySelector("p");
    p.textContent = "The most common advice in the top Reddit comment for these posts. Want advice tailored to your situation? ";
    const link = document.createElement("button");
    link.className = "link";
    link.textContent = "Talk it through in Chat mode.";
    link.addEventListener("click", () => setMode("chat"));
    p.appendChild(link);
  }
  renderPanel();
}

function setMode(m) {
  mode = m;
  const isTree = m === "tree";
  for (const [id, on] of [["mode-chat", !isTree], ["mode-tree", isTree]]) {
    $(id).classList.toggle("active", on);
    $(id).setAttribute("aria-selected", String(on));
  }
  $("tree-ui").hidden = !isTree;
  for (const id of ["messages", "composer", "store-note"]) $(id).hidden = isTree;
  $("examples").hidden = isTree || agent.state.messages.length > 1;
  if (isTree) { $("key-card").hidden = true; renderTree(); }
  else {
    if (!chat) showKeyCard();
    renderPanel();
  }
  try { history.replaceState(null, "", isTree ? "#tree" : location.pathname + location.search); } catch { /* ignore */ }
}

function reset() {
  if (mode === "tree") { treeRestart(); return; }
  if (busy) return;
  newAgent();
  conversationId = newId();
  $("messages").innerHTML = "";
  $("examples").hidden = false;
  $("composer").classList.remove("locked");
  $("input").disabled = false;
  greet();
  renderPanel();
}

/* ─── API key ──────────────────────────────────────────────────── */
function loadKey() { try { return localStorage.getItem(KEY_STORE); } catch { return null; } }
function forgetKey() {
  chat = null;
  try { localStorage.removeItem(KEY_STORE); } catch { /* storage unavailable */ }
}
function useKey(key) {
  chat = elmChat(key);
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
$("mode-chat").addEventListener("click", () => setMode("chat"));
$("mode-tree").addEventListener("click", () => setMode("tree"));
$("tree-yes").addEventListener("click", () => treeAnswer("yes"));
$("tree-no").addEventListener("click", () => treeAnswer("no"));
$("tree-undo").addEventListener("click", treeUndo);
$("tree-restart").addEventListener("click", treeRestart);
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
  if (PROXY_URL) {
    chat = proxyChat(PROXY_URL, { extra: () => ({ conversation_id: conversationId, store: !$("no-store").checked }) });
    newAgent();
  } else {
    const saved = loadKey();
    if (saved) useKey(saved); else showKeyCard();
  }
  walk = { nodeId: tree.root_id, path: [], done: false };
  greet();
  if (location.hash === "#tree") setMode("tree"); else renderPanel();
}
boot().catch((err) => addBubble("error", `Could not load the tree: ${err.message}`));
