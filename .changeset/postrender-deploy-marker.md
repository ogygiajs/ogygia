---
'@ogygia/postrender': patch
---

The deploy check writes the build marker only when the build changed, not on every boot (a write per boot on Workers KV).
