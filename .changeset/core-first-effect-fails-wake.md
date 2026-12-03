---
'@ogygia/core': patch
---

An island or live region whose first `$effect` or `onMount` throws (one that reads a value whose class did not load) now fails its own wake, says `island_hydrate_failed` once and tells `regionFailed`; every other region still wakes and updates. Before, the throw escaped uncaught and the island stayed marked as awake.
