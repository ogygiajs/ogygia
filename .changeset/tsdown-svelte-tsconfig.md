---
'@ogygia/tsdown-plugin-svelte': patch
---

Component types are made with `isolatedDeclarations` off also when the config comes from a parent folder or the named `tsconfig` is missing, and a package with no config at all gets an error that says what to add.
