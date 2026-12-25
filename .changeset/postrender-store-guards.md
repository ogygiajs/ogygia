---
'@ogygia/postrender': patch
---

A refused, given-up or never-answered store evict now hides the copies from before it until the store confirms or the TTL passes, and every clear settles within 2 s, reporting what failed.
