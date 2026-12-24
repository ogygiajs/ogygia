---
'@ogygia/postrender': patch
---

On Valkey and Upstash, a failed put can no longer land after its take-back; an expired put logs `postrender_put_expired`, and a `put` override that does not pass its options on is unfenced and logs `postrender_put_unfenced`.
