---
'@ogygia/core': patch
---

A region prop whose prototype chain hides a function is refused, and a Map, Set, Date, RegExp, Error, boxed primitive, buffer or typed array cut off from its prototype fails with a coded error, not crossing as plain.
