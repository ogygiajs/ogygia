---
'@ogygia/rewrite': patch
---

When the restorer chunk does not load, its error is printed before the page's wait for the restorer settles, so the region answers held for it go on only after the failure is said.
