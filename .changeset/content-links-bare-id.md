---
'@ogygia/content': patch
---

The `links()` check judges a bare page id (`[Install](install)`, `releases/0.17#notes`) through the same resolver `Link` uses, so a bare link to a missing page or anchor is reported. A link to a file (`diagram.png`, `./x`) that names no page is still not judged.
