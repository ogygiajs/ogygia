---
'@ogygia/machine': patch
---

`observe()` and `trace()` hear a move made inside an observer after the move that observer was told, so every observer hears every move in the order it happened.
