---
'@ogygia/compiler': patch
'ogygia': patch
---

A `svelte.config.js` that still calls `ogygia.extensions()` or `ogygia.preprocess()` stops with `config_helper_moved`, naming the fix (drop it, or use the helper from `@ogygia/content/vite`), instead of a bare `ogygia.extensions is not a function`.
