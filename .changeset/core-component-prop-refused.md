---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

A Svelte component passed as an island or region prop is now refused with `function_prop_cannot_cross` instead of crossing as a frozen copy of its default render.
