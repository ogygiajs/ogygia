---
'@ogygia/core': patch
---

`cached_render` now reports `none`, not `miss`, for a render too heavy for the render cache to keep, so the profiler no longer shows it as a miss that will hit next time.
