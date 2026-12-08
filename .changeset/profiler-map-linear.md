---
'@ogygia/devtools': patch
---

The profiler's server module map now takes time linear in the chunk, so a big server chunk no longer adds minutes to writeBundle and closeBundle, and closeBundle reuses writeBundle's map when no chunk changed.
