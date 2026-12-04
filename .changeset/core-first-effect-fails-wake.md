---
'@ogygia/core': patch
---

An island or live region whose first `$effect` or `onMount` throws now fails its own wake and says `island_hydrate_failed` once and tells `regionFailed`, while every other region still wakes.
