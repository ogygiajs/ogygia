---
'@ogygia/router': patch
---

A table-wide `load` that throws `error()` turns the visitor away before any layout or page load starts, and an error page gets only the data of the layouts it renders inside, never the page's or a deeper layout's: a refused visitor's error page no longer carries the data it was refused.
