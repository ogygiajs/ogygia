---
'@ogygia/federation': patch
---

A nested write to shared state (a push, a field, `Map#set`) now passes the plain-data check and stores a copy, as a whole write does, including writes through Map/Set reads and the vanilla door's `get()`.
