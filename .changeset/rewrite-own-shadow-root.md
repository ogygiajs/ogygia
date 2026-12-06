---
'@ogygia/rewrite': patch
---

A matched element with its own declarative shadow root is left unrendered and said as `rewrite_element_failed`, so its root survives and a custom element inside that root is rendered and restored.
