---
'@ogygia/tsdown-plugin-svelte': patch
---

The README's tsdown config sets `fixedExtension: false`, so a shipped component's `./util.js` import finds the built file, and the options table lists `tsconfig`.
