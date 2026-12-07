---
'@ogygia/core': patch
---

A failed hydrate's put-back now keeps an element whose open shadow root a script attached, with that same root, its listeners, slots, sheets and focus, instead of dropping the root.
