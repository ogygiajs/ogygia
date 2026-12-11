---
'@ogygia/rewrite': patch
---

A stream chunk that ends inside a tag no longer makes the rewrite refuse, or read with the wrong surrounding elements, the matched elements after it.
