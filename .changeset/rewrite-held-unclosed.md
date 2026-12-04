---
'@ogygia/rewrite': patch
---

A held element with no end tag of its own now fails with the new code `rewrite_held_unclosed` instead of reaching `render` unheld.
