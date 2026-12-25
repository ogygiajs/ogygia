---
'@ogygia/postrender': patch
---

A post whose store evict is given up at its 2 s deadline no longer lets the redirect's GET get the page from before the post: until the store answers, that page renders fresh.
