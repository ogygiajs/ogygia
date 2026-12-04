---
'@ogygia/core': patch
---

A region whose link the browser knows has expired (a page kept in a cache for longer than its links last) asks for a fresh link at once, one request instead of a refused request and then the renewal; if the server will not renew it (the browser's clock runs hours ahead, or the link expired too long ago), the region asks with it as before.
