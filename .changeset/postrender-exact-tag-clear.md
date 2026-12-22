---
'@ogygia/postrender': patch
---

A publish now clears only pages whose stored render read that source: a page re-stored after reading other sources leaves the old sources' tag sets on Valkey, Upstash and Cloudflare KV.
