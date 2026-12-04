---
'@ogygia/core': patch
---

A remote seed holding a transportable class that did not load now seeds every other query; only that one query's value fails where it is read. Before, every seeded query on the page was dropped.
