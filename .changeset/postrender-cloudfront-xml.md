---
'@ogygia/postrender': patch
---

CloudFront invalidation paths are escaped for its XML, so a path with `&` or `<` no longer breaks the request.
