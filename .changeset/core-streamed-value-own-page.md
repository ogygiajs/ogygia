---
'@ogygia/core': patch
---

A streamed page value that arrives after a navigation swapped its page out is no longer decoded: it loads none of its classes and says nothing (not even a dev warning) on the page now on screen.
