---
'@ogygia/compiler': patch
'@ogygia/core': patch
---

On SvelteKit 3, an app whose `transport` hook or `hooks.client` imports `$app/env/public` finds its dynamic public variables on every `csr = false` page, also one whose regions read none, or that has no region (#2212).
