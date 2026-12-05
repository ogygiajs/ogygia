---
'@ogygia/core': patch
---

The tag walk no longer lets an end tag like `</desc>`, `</title>` or `</mi>` close its svg or math element while an HTML tag is open inside it, since browsers ignore that end tag.
