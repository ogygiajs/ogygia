---
'@ogygia/core': minor
---

For plugin authors, the read set's `reads.visitor(input)` is now `reads.vary(name, value?)`: call `reads.vary(input)` where you called `reads.visitor(input)`, and read every vary with its value in `reads.varies`.
