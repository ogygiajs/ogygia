---
'@ogygia/core': patch
---

An island or live region whose first `$effect` or `onMount` throws now fails its own wake and says `island_hydrate_failed` once, while every other region still wakes.
