---
'@ogygia/image': patch
---

The plugin's `writeBundle` and `closeBundle` hooks no longer set `sequential: true`, which Rolldown ignores: Vite 8 already runs these hooks one plugin after another, so the order is unchanged.
