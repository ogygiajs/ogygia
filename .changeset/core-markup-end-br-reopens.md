---
'@ogygia/core': patch
---

The tag walk reads `</br>` as a `<br>`, so it reopens formatting cut by `</p>` the way browsers do, and a region after it is no longer misplaced.
