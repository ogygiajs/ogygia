---
'@ogygia/tsdown-plugin-svelte': patch
---

A shipped component and its types import the files the build really writes: `./x.ts` becomes `./x.mjs`, or your own extension, when that is what tsdown writes, no longer always `./x.js`.
