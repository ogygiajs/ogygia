---
'@ogygia/compiler': patch
---

A vitest project with `environment: 'jsdom'` (or `happy-dom`) can now load modules that import `ogygia`: core's browser and server halves are picked by the build leg, not by the `browser` resolve condition, which vitest leaves off its jsdom environment, so the browser leg no longer gets the server half and fails with `virtual_wrong_realm`.
