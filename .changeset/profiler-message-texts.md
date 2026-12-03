---
'@ogygia/devtools': patch
---

The profiler's `devtools_profiler_store_init_failed` and `devtools_profiler_mount_failed` messages now say what really happens: the store is tried again on its next use, and a missing `node:inspector` no longer stops the profiler.
