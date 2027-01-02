---
'@ogygia/router': patch
---

Every `server-timing` value set with `c.setHeaders()` in one request now reaches a hook-served answer, next to any the returned `Response` already has, instead of only the last one.
