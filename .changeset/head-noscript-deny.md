---
'@ogygia/core': patch
---

A client navigation no longer adopts a refresh, CSP or cookie meta, a `<base>` or a runtime script that sits inside a next page's head element, such as its `<noscript>`.
