---
'@ogygia/postrender': patch
---

A store evict that never answers stops guarding its page once a new `postrender.handle()` is given another store, and waits on the old store then settle as reported failures; `postrender_store_failed` names this limit.
