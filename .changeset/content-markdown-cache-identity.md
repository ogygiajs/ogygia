---
'@ogygia/content': patch
---

The markdown disk cache now renders a page again when a parse plugin, fence meta parser, variant generator, the lockfile, or the Vite or Svelte config changes, instead of serving stale output until `cacheSalt` is bumped.
