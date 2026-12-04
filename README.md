# Relationship advice agent

A chat agent that listens to your relationship story, asks a few natural
questions, and gives advice grounded in the depth-5 EXIT/REPAIR decision tree
from *Can LLMs Give Relationship Advice?* (Cetinkaya & Elmas, 2026), trained on
1,337 Reddit relationship-advice posts.

- `core.js`: prompt, `record_answer` tool, and the agent loop (Claude Opus 5.5
  via the Messages API). Claude converses; the code owns the tree.
- `agent.js`, `index.html`, `agent.css`: the browser UI and live tree panel.
- `tree.json`: the tree, with per-question probing goals.

The page has no backend. It calls the Claude API from the browser with the
visitor's own Anthropic API key, which is sent only to `api.anthropic.com`.

A research demo, not therapy.
