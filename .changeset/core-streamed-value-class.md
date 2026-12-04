---
'@ogygia/core': patch
---

A streamed page value holding a transportable class now loads that class before it resolves, and a class that cannot load fails only where its value is read.
