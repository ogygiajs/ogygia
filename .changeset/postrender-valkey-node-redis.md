---
'@ogygia/postrender': patch
---

`ValkeyStore` calls node-redis v4 the way it reads its arguments: pages expire with the TTL, a prefix eviction deletes only ogygia's keys (it could delete any key, sessions included), and a tag eviction drops every page it names, not the first one alone.
