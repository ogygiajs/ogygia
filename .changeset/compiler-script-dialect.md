---
'@ogygia/compiler': patch
---

The macros read each component script in the dialect its `lang` names, so TypeScript in a `lang="ts"` script no longer hides a macro call.
