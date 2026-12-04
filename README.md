# Relationship advice agent

A chat agent that listens to your relationship story, asks a few natural
questions, and gives advice grounded in the depth-5 EXIT/REPAIR decision tree
from *Can LLMs Give Relationship Advice?* (Cetinkaya & Elmas, 2026), trained on
1,337 Reddit relationship-advice posts.

- `core.js`: prompt, `record_answer` tool, and the agent loop. The model
  converses; the code owns the tree.
- `elm.js`: streaming client for Qwen (`Qwen/Qwen3.5-397B-A17B-FP8`) on the
  University of Edinburgh's ELM API (OpenAI-compatible).
- `agent.js`, `index.html`, `agent.css`: the browser UI and live tree panel.
- `tree.json`: the tree, with per-question probing goals.

The page has no backend. It calls ELM from the browser with the visitor's own
ELM API key, which is sent only to `elm.edina.ac.uk`.

A research demo, not therapy.
