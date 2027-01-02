---
'@ogygia/router': patch
---

A route with several params in one segment, like `/[from]-[to]`, has all of them typed in `c.params`, `href()` and the typed client, not only the first.
