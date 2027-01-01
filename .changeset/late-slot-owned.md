---
'@ogygia/router': patch
'@ogygia/core': patch
---

A late region inside a streamed page's slot is now cancelled on the server when the page throws or replaces that slot, instead of being baked and then silently dropped in the browser.
