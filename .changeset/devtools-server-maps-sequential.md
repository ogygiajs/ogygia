---
'@ogygia/devtools': patch
---

The profiler's build plugins no longer set `sequential: true` on their client-maps `writeBundle` and maps `closeBundle`, which Rolldown ignores, so the order they run in is unchanged.
