---
'@ogygia/router': patch
---

`redirect()` now throws an error for a status outside 300 to 308, as Kit does, instead of answering with it.
