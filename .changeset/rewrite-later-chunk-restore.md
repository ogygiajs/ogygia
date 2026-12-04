---
'@ogygia/rewrite': patch
---

A streamed page's later chunk now restores only what arrived since the last restore, instead of reading the whole document about five times per chunk.
