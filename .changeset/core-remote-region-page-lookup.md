---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

A region a remote call renders now looks its page up (re-running the page's server `load`s for its `page.data`) only when the build says the region's tree reads `page.data`; a region that renders from its props alone no longer costs a page load per call.
