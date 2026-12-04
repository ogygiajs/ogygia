---
'ogygia': minor
---

The `ogygia` command and its MCP server are removed (`@ogygia/cli` stops at 0.17): `npx ogygia …` now only prints `command_removed` and exits 1, so take the `ogygia` entry out of your `.mcp.json`; `ogygia perf` and `ogygia bisect` are not part of 0.18.
