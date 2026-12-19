---
'@ogygia/postrender': patch
---

`ValkeyStore` and `UpstashStore` run each put and each tag eviction as one Lua script (`EVAL`, on any Redis or Valkey version), so replicas sharing a server never leave a stored page that no source invalidation reaches.
