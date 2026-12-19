---
'@ogygia/federation': patch
---

A nested write to shared state (a push, a field, `Map#set`, `Set#add`) now passes the same plain-data check as a whole write: a function or class instance throws at the write site and changes nothing.
