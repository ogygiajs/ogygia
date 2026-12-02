---
'@ogygia/content': patch
---

Search comes back after its worker crashes, its index fails to download, or the page refuses to start the worker: the next term starts a new worker and loads the index again (at once the first time, then waiting longer while it keeps failing before it answers a query), instead of every search failing until the page is reloaded.
