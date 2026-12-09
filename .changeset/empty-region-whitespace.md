---
'@ogygia/core': patch
---

A region waiting on a visible wake whose server HTML holds only comments and whitespace now gets a box, so it is seen and wakes; the dev `region_visible_empty` error covers it too.
