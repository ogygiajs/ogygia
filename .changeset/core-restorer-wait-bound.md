---
'@ogygia/core': patch
---

A router navigation waits for a page's restorer for at most 3 seconds, and only while it is still the current visit. If the restorer never loads, the browser loads the page itself instead of the navigation hanging.
