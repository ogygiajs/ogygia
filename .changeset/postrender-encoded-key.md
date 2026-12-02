---
'@ogygia/postrender': patch
---

A page is stored under its path as the URL carries it, still encoded: a request for `/x/a%2Fb` no longer stores a page that `/x/a/b` is then answered with.
