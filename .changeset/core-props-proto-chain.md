---
'@ogygia/core': patch
---

A region prop whose prototype chain hides a function is now refused, and a Map, Set, Date, buffer or typed array cut off from its own prototype fails with a coded error instead of crossing as a plain object.
