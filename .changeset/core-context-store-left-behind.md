---
'@ogygia/core': patch
---

A `setContext` store with methods ogygia cannot rebuild no longer stops the page: that key stays out of islands, the server warns `store_method_cannot_cross` naming it, and an island that reads it fails with that code.
