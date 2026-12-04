---
'@ogygia/core': minor
---

Every `regionMount` now gets exactly one `regionUnmount` with the same entry, also for a region whose wake fails, whose later render throws, or that leaves the page while it wakes.
