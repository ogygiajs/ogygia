---
'@ogygia/core': patch
---

`ogygia.handle()` now records the cookies a request sets, so an answer a plugin builds outside Kit's `resolve` can send them.
