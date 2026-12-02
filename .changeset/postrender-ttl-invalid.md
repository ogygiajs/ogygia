---
'@ogygia/postrender': patch
---

`postrender({ ttl })` with a value that is not a number fails the config with `postrender_ttl_invalid`, instead of making every stored page a miss.
