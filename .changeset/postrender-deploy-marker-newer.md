---
'@ogygia/postrender': patch
---

A deploy check tried again after a failure no longer writes its build over a newer build's marker, and writes its marker again if the store lost it, so the next deploy still drops its pages.
