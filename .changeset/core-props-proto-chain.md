---
'@ogygia/core': patch
---

A region prop whose prototype chain hides a function, or a Map, Set or typed array cut off from its own prototype, is now refused with a coded error instead of crossing without it.
