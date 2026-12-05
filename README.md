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

The page calls a small Cloudflare Worker proxy (`../reltreeagent-proxy`) that
holds the ELM key as a secret and only forwards Qwen chat requests from this
site, with per-IP rate limiting. Set `PROXY_URL` to `""` in `agent.js` to
have visitors enter their own ELM key instead.

A research demo, not therapy.
