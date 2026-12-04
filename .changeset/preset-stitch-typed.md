---
'@ogygia/compiler': patch
---

The `OgygiaPreset` type now takes `stitch` (`true`, `'serve'` or `'edge'`), which the build already accepted, so a typed `vite.config.ts` with a stitched preset type-checks.
