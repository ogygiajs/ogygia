---
'@ogygia/compiler': patch
---

The `region_dotted_tag` error now tells you to mark the leaf import with `with { wake: '…' }` (or `render`), the keys the compiler accepts, instead of the removed `hydrate|defer`.
