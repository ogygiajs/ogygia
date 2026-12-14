---
'@ogygia/core': patch
---

`cached_render` now reports `none` when a render that runs alone (a dynamic hole, or a copy rendered for one visitor) throws, as a cached render that throws already did; the error is still thrown.
