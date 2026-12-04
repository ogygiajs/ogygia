---
'@ogygia/rewrite': patch
---

When the restorer chunk does not load, the region answers waiting for it go on at once, and the error is still printed, even when the wording chunk loads late, never loads, or the console throws.
