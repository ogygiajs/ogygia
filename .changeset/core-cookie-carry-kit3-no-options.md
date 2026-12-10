---
'@ogygia/core': patch
---

On SvelteKit 3, a cookie set with no options (`cookies.set(name, value)`) is now carried on an answer built outside `resolve`, instead of throwing a `TypeError`.
