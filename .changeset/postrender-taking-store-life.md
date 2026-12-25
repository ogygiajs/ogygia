---
'@ogygia/postrender': patch
---

A store evict that never answers stops guarding its page once a new `postrender.handle()` replaces that store, and waits on the old store settle then; `postrender_store_failed` now names this limit.
