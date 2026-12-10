---
'@ogygia/core': patch
---

A region whose first `$effect`, `onMount` or later render takes its own region off the page and then throws now says `island_hydrate_failed` or `region_rerender_failed` once, instead of nothing.
