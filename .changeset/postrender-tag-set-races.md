---
'@ogygia/postrender': patch
---

`ValkeyStore` and `UpstashStore` run each put and tag eviction as one Lua script, so no stored page escapes source invalidation; a client or server that cannot run scripts now stores nothing and reports `postrender_store_failed`.
