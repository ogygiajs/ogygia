---
'@ogygia/postrender': patch
---

Kit's `__data.json` request for a stored page gets Kit's data, never the stored HTML, so client-side navigation on a stored `csr = true` page works.
