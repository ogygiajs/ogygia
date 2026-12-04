---
'@ogygia/core': patch
---

A region whose link the browser knows has expired (a page kept in a cache for longer than its links last) asks for a fresh link at once, one request instead of a refused request and then the renewal; if the server says the link is still good (the browser's clock runs hours ahead), the region asks with it as before.
