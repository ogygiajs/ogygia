---
'@ogygia/postrender': patch
---

On Valkey and Upstash, a page stored while its id is being cleared now stays reachable by a later clear by id prefix, instead of staying stored until its TTL ends.
