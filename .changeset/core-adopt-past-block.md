---
'@ogygia/core': patch
---

The markup model now reads an `<a>` or `<nobr>` start tag past a block as the browser does: it takes the outer one out, and the block stays open.
