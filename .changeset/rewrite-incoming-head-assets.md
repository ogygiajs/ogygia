---
'@ogygia/rewrite': patch
---

Restoring an incoming router page keeps its page sheets in that page's own head until the swap, so they no longer style the current page early or stay behind when the navigation is cancelled.
