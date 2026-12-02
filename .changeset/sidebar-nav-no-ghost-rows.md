---
'@ogygia/content': patch
---

A page change from a scrolled sidebar no longer shows the sidebar's scrolled-out rows over the header or the sidebar's top row, in every browser: the header and the top row now sit on view-transition layers above the sidebar's, and the themes' panel clip (which only Chromium could use) is gone.
