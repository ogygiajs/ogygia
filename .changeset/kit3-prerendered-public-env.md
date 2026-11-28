---
'@ogygia/compiler': patch
'@ogygia/core': patch
---

On SvelteKit 3, a region on a prerendered `csr = false` page reads the deployed server's dynamic public variables (`$app/env/public`, `static: false`), as Kit's own prerendered page does, instead of the values from the build: the page's code waits for Kit's `_app/env.js`, at most 10 seconds. If it does not load, the code runs, those variables read `undefined` until the next navigation (a full page load), and it warns `kit_env_missing` (#2212).
