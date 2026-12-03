---
'@ogygia/core': patch
---

A page seed or page context value whose transportable class did not load now fails only the regions that read it: they do not wake and say why, and every other region wakes. Before, every region woke with that value quietly missing.
