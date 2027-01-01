---
'@ogygia/router': patch
---

A streamed page whose first yield cannot render, or whose layout throws before streaming starts, now ends its generator, so its `finally` runs (an open cursor is closed).
