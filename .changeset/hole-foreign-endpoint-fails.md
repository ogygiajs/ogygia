---
'@ogygia/core': patch
---

A deferred region whose endpoint is on another origin now fails like any hole that can never be answered, telling the `holeFailed` hook and saying `region_fetch_failed`, instead of silently keeping its fallback.
