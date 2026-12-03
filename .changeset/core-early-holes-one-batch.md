---
'@ogygia/core': patch
---

The holes a page loads at once now start as one batch request from the page's head, not one request each, so the server runs the page's `load` for their page data once per page view instead of once per hole.
