---
'@ogygia/federation': patch
---

A nested write to shared state (a push, a field, `Map#set`) is now checked as plain data and stored as a copy, and the vanilla door's `get()` returns a frozen plain copy: write with `set()`.
