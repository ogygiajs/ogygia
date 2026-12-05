---
'@ogygia/rewrite': patch
---

A held element now ends where the browser ends it: when its parent's end tag closes it first, the rewrite fails with `rewrite_held_unclosed`.
