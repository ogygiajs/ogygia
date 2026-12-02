---
'@ogygia/postrender': patch
---

In dev, a router page a build would store is labeled `would-store` instead of refused for `no-store`, and a request with a cookie or `authorization` is no longer labeled `would-store`.
