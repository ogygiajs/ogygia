---
'@ogygia/core': patch
---

Page facts holding a transportable class now load that class before they are read, and when it cannot load only that value fails where it is read. Before, every fact in that answer was dropped with nothing said in production.
