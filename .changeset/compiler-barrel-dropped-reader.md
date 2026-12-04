---
'@ogygia/compiler': patch
---

A server region that imports a name from a barrel no longer looks its page up only because the barrel also re-exports a module that reads `page.data`.
