---
'@ogygia/compiler': patch
'@ogygia/content': patch
---

A module with its own `Symbol` (a component named `Symbol`, an import or a const) builds again: ogygia's marks read `globalThis.Symbol`, not a name the module can shadow.
