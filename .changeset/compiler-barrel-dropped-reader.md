---
'@ogygia/compiler': patch
---

A server region that imports a name from a barrel no longer looks its page up because the barrel also re-exports a module that reads `page.data`: a reader whose code the server output dropped reads nothing. A barrel that re-exports `page` itself still counts as a reader.
