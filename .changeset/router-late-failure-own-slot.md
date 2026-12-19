---
'@ogygia/router': patch
---

A streamed page whose generator throws, or whose late region holds a value that cannot render, now shows the error card in that slot alone, and every late region outside that slot still streams in.
