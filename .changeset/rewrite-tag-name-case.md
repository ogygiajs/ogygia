---
'@ogygia/rewrite': patch
---

A rewrite reads and matches tag names lower-casing ASCII letters only, as HTML does: `match: 'x-É'` matches `<X-É>` and no longer `<x-é>`.
