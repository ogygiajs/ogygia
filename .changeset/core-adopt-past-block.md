---
'@ogygia/core': patch
---

The markup model now reads a link or other formatting tag that the browser adopts past a block as the browser does: it takes that element out, and the block stays open, so later matches are no longer refused.
