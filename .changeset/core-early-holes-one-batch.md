---
'@ogygia/core': patch
---

The holes a page loads at once now start as one batch request from the head, so the page's `load` runs once per page view instead of once per hole.
