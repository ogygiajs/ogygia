---
'@ogygia/core': patch
---

A region whose render reads a class whose module failed to download now fails its wake with the server HTML kept, instead of Svelte clearing it and rendering again.
