---
'@ogygia/core': patch
---

A region's first `$effect` or `onMount`, or a later render, that takes its own region off the page and then throws is now said once (`island_hydrate_failed` or `region_rerender_failed`). Before, the region's teardown let the island go before the region's boundary handed the throw on, and nothing was said.
