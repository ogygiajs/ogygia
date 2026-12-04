---
'@ogygia/core': patch
---

The tag walk marks an end tag that closes through an open `<dialog>` as unsure, since Firefox keeps it from closing and Chromium and WebKit do not.
