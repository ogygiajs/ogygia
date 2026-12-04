---
'@ogygia/core': patch
---

The markup walk now reads `<svg>` and `<math>` as the browser does: CDATA is text, `style` and `script` hold markup, and HTML rules return inside `foreignObject`.
