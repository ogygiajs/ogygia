---
'@ogygia/compiler': patch
---

The `as_region_removed` message is gone: an `import.meta.og.asRegion(…)` call is now a type error (`asRegion` is not on `import.meta.og`) and a `TypeError` where it runs; mark the import itself instead.
