---
'@ogygia/core': minor
---

With the request model on, core alone writes `cache-control` from what the render read, so a page that read a visitor's cookie stays private unless the edge caches by that value (plugins set `facts.grant` instead).
