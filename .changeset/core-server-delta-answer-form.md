---
'@ogygia/core': patch
---

A server-delta router fetch (`router: { serverDelta: true }`) is marked as not the whole document, so postrender never stores the partial render and serves it to a full page load.
