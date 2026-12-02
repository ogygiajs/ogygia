---
'@ogygia/content': patch
---

The `links()` check judges a bare page id (`[Install](install)`, `releases/0.17#notes`, a missing `releases/0.99`) through the same resolver `Link` uses, so a bare link to a missing page or anchor is reported. A link to a file (an extension with a letter, such as `diagram.png`, or `./x`) that names no page is still not judged.
