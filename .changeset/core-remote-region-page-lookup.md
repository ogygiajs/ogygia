---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

A region a remote call renders now looks its page up only when its tree reads `page.data`, `page.params` or `page.route`, or the call passes it code.
