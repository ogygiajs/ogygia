---
'@ogygia/router': patch
---

A POST that names no action, on a page with only named actions, is answered 405 with an `Allow` header that no longer lists `POST`.
