---
'@ogygia/tsdown-plugin-svelte': patch
---

The README's tsdown config sets `fixedExtension: false`, so a shipped component's `./util.js` import finds the built file, the options table lists `tsconfig`, and the install notes give the Svelte 5.40 minimum and the tsconfig and classic TypeScript that types need.
