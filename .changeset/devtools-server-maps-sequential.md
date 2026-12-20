---
'@ogygia/devtools': patch
---

The profiler's client-maps `writeBundle` no longer sets `sequential: true`, which Rolldown ignores: Vite 8 already runs it after other plugins' `writeBundle`, so the order is unchanged.
