---
'@ogygia/content': patch
---

The `links()` check judges a bare page id (`[Install](install)`, `install#run`), read as `Link` reads it, so a bare link to a missing page or anchor is reported. A link to a file (`diagram.png`, `./x`) is still not judged.
