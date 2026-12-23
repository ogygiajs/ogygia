---
'@ogygia/postrender': patch
---

On Valkey and Upstash, a publish now clears only pages whose stored render read that source; Workers KV may still clear a page an earlier render of it read, until its TTL ends.
