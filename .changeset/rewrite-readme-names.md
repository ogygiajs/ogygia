---
'@ogygia/rewrite': patch
---

The README's samples use `rewrite()` from `@ogygia/rewrite/vite` and `rewrite({ match, render })` / `rewrite({ page })` from `@ogygia/rewrite`, the names the package exports, in place of `reshape` and `ReshapeTransform`, which it never did.
