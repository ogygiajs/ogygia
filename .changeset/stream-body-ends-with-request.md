---
'@ogygia/router': patch
---

A streamed page whose request ends while late parts are still loading now ends its response body with an abort error, instead of leaving it open so readers wait for ever.
