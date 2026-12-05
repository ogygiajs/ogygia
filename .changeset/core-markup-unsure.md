---
'@ogygia/core': patch
---

Where the browser may build the tree differently from the walk, such as a `</b>` that closes a `<b>` it opened again after `</p>`, the walk now marks later svg and raw-text reads as contested instead of guessing.
