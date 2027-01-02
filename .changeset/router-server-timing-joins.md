---
'@ogygia/router': patch
---

Every `server-timing` value set with `c.setHeaders()` in one request now reaches a hook-served answer, joined as Kit joins them, instead of only the last one. A `server-timing` header the returned `Response` already has is kept next to them.
