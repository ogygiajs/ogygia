---
'@ogygia/compiler': patch
'@ogygia/core': patch
---

On SvelteKit 3, a region on a prerendered `csr = false` page reads the deployed server's dynamic public variables (`$app/env/public`, `static: false`), as Kit's own prerendered page does: the page's code waits for Kit's `_app/env.js`, at most 10 seconds, once in a document. The page keeps the values from the build, as before, when `env.js` does not load in time or another script runs the app's code first (it warns `kit_env_missing`), and in two kinds of build, which warn `kit_env_prerendered`: one whose plugin's browser half, or a code splitting group with the runtime, reaches `$app/env/public`, and one where only an installed package the build cannot follow imports it (#2212).
