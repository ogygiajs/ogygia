---
'@ogygia/compiler': patch
'@ogygia/content': patch
---

A module with its own `Symbol` or `String` (a component of that name, an import or a const) builds and renders again: what ogygia writes into it reads globals off `globalThis`.
