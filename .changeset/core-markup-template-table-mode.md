---
'@ogygia/core': patch
---

The markup walk now drops a table part in a template that opened with another tag, as browsers do, instead of reading it as a table row or cell.
