---
'@ogygia/rewrite': patch
---

A streamed page's restore calls count stand-ins and skip hosts inside templates, and a call that waits for a safe place goes out merged with the next one, so the restorer reads the whole page less often.
