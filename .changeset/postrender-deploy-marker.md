---
'@ogygia/postrender': patch
---

The deploy check writes the build marker only when the build changed (no write per boot on Workers KV), and a check that failed waits 30 seconds before a request tries it again.
