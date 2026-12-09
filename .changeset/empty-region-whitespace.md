---
'@ogygia/core': patch
---

A region waiting on a visible wake that draws only comments and whitespace (a client-only component) now gets a box once the runtime watches it, so it wakes when scrolled to; a region holding only text keeps no box of its own.
