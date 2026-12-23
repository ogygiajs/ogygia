---
'@ogygia/flags': patch
---

An adapter deciding a flag in a public server island's render no longer sees the visitor's cookies or Kit event: `io.cookie` and `io.event` are the stranger request core renders it with. `testRequest({ stranger: true })` reads the same way.
