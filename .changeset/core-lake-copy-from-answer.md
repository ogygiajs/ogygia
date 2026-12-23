---
'@ogygia/core': patch
---

A `remount="swr"` lake now keeps its refresh's server HTML as the copy its next remount paints, not its live DOM, so an island that woke before the refresh no longer makes that remount fail to hydrate.
