---
'@ogygia/postrender': patch
---

In dev, a request with a cookie or `authorization` header is no longer labeled `would-store`, since a build never stores its render.
