---
'@ogygia/core': minor
'ogygia': minor
---

Core mints the browser id `og-vid` only when a plugin asks and the consent cookie `vid.requires` names is present, and `vidLine()` from `ogygia/edge-cookie` writes the same line in an edge function.
