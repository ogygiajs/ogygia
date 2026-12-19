---
'@ogygia/federation': patch
---

A nested write to shared state (a push, a field, `Map#set`) is now checked and stored as a copy, Map and Set methods hand callbacks only the state, and the vanilla door's `get()` returns a frozen plain copy. Typed arrays, `ArrayBuffer`, `DataView`, `URL`, `URLSearchParams` and boxed primitives in shared state now keep their methods, getters and setters, and an object passed twice in one write stays one object.
