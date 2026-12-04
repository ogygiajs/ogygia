---
'@ogygia/core': patch
---

A region rendered outside its page now waits at most 5 s for its page's data lookup, and a server runs at most 8 such page loads at once.
