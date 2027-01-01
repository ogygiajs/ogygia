---
'@ogygia/federation': patch
---

A nested write to shared state (a push, a field, `Map#set`) is now checked and stored as a copy, Map and Set methods hand callbacks only the state, and the vanilla door's `get()` returns a frozen plain copy.
