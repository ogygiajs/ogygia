---
'@ogygia/core': patch
---

Page facts holding a transportable class now load that class first, and when it cannot load only that value fails, instead of every fact being dropped silently.
