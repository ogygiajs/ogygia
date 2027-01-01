---
'@ogygia/core': patch
---

A deferred region whose endpoint is on another origin now fails like any hole that can never be answered: apps now see this failure in the `holeFailed` hook (reason `error`) and as `region_fetch_failed` in production, where before it kept its fallback silently.
