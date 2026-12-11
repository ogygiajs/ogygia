---
'@ogygia/core': patch
---

A `beforeNavigate` guard that cancels a Back or Forward now steps the browser back to the entry it left, so the address bar and the history stay on the page on screen (they were left one entry off), also after the app rewrites the page's entry with `history.replaceState` (in browsers with the Navigation API).
