---
'@ogygia/content': patch
---

Search comes back after its worker crashes or its index fails to download: the next term starts a new worker and loads the index again (at once the first time, then waiting longer while it keeps failing), instead of every search failing until the page is reloaded.
