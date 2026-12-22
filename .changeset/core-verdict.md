---
'@ogygia/core': minor
---

With the request model on, core alone writes each answer's `cache-control` from what it read, so a keyed answer stays private unless the edge in front proved its key (plugins set `facts.grant` instead).
