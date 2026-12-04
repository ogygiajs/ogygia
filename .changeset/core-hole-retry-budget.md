---
'@ogygia/core': patch
---

A page's regions share one budget of retries: when many fail at once (an outage), ten regions send at most twelve requests instead of thirty, while a region that fails alone keeps all of its retries.
