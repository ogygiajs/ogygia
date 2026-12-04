---
'@ogygia/core': patch
---

An end tag like `</foreignObject>` read in math that would close an svg element of that name now makes the tag walk contested, since Firefox closes it and Chromium and WebKit do not.
