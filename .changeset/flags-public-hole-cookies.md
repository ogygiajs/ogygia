---
'@ogygia/flags': patch
---

An adapter deciding a flag in a public server island's render gets the stranger request core renders it with, not the visitor's cookies or Kit event, and `testRequest({ stranger: true })` reads the same way.
