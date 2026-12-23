---
'@ogygia/core': minor
---

For plugin authors, `reads.visitor(input)` becomes `reads.vary(name, value?)`; call `reads.vary(input)` where you called `reads.visitor(input)`, and find each vary a render read, with its value, in `reads.varies`.
