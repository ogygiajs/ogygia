---
'@ogygia/content': patch
---

The `links()` check now judges a bare page id, such as `[Install](install)`, with the resolver `Link` uses, so a bare link to a missing page or anchor is reported.
