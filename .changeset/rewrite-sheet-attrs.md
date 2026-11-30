---
'@ogygia/rewrite': minor
---

A result's sheet can carry attributes on its tag (`attrs: { media, … }`, values escaped; a handler, an ogygia mark, `is`, a name that starts with `xmlns` or `shadowroot` fails the element), and a shadow root that adopts the sheet keeps its `media`.
