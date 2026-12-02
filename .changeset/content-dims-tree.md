---
'@ogygia/content': minor
---

A `dimensions()` outline's `tree(base, ctx)` now has the `Outline.tree` signature: it gives the default coordinate's tree in read context `ctx`. It no longer takes a coordinate as its second argument, where generic code passed its read context and lost it; use `site.nav({ slug })` for another coordinate's tree.
