---
'@ogygia/postrender': patch
---

The memory store drops a page's tags when the page leaves or is stored again, so its tag index stays as small as its live pages and an old tag no longer evicts a re-stored page.
