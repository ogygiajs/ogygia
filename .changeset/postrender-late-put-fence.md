---
'@ogygia/postrender': patch
---

On Valkey and Upstash, a put that fails and lands after its page was taken back out no longer stores a page from before a publish: the take-back fences the put.
