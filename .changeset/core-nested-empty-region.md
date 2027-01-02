---
'@ogygia/core': patch
---

The empty-region style no longer gives an empty nested region waiting on a visible wake an inline box for its whole life: a nested region wakes with its parent.
