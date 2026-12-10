---
'@ogygia/core': patch
---

A held region whose code failed to load while offline now wakes when the connection returns, as an island does. It used to keep its server HTML with buttons that did nothing until a reload.
