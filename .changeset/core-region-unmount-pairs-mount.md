---
'@ogygia/core': minor
---

Every `regionMount` now gets exactly one `regionUnmount` with the same entry, also when a region's wake fails, its later render throws, or it leaves while waking, so devtools reports what a failed region left behind.
