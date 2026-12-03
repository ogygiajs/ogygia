---
'@ogygia/compiler': patch
---

On SvelteKit 2, a region on a `csr = false` page whose island imports `$env/dynamic/public` (or `$app/env/public` with `experimental.explicitEnvironmentVariables`) now hydrates and reads the values the server has, where it used to throw on import.
