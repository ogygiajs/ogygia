---
'@ogygia/core': patch
---

An end tag like `</foreignObject>` read in svg that would close an HTML element of that name now makes the tag walk contested, since Firefox closes it and Chromium and WebKit do not.
