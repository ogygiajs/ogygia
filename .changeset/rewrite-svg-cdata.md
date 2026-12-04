---
'@ogygia/rewrite': patch
---

Inside `<svg>` and `<math>`, CDATA is now read as text and `style` as markup, as the browser reads them, so marks there are planned only where they are real.
