---
'@ogygia/core': patch
---

A router navigation whose page restorer takes over 3 seconds, or fails to load, now becomes a full page load instead of a client navigation, rather than hanging.
