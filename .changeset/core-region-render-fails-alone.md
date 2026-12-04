---
'@ogygia/core': patch
---

A woken region whose render throws (a kept or live region reading a value whose class did not load, after a navigation or a tick) is now taken down alone and says `region_rerender_failed` once; every other region keeps updating. Before, the throw stopped Svelte's whole update, so the regions after it stopped updating for good.
