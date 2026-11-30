---
'@ogygia/core': patch
---

A region whose island code fails to download while the browser is online (for example just after Wi-Fi comes back and `online` fires) now tries again after 0.5 s and 1 s, as a hole's fetch does, instead of staying asleep until a reload; once its tries run out it says `island_load_failed` as before.
