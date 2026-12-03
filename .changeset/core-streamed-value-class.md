---
'@ogygia/core': patch
---

A streamed page value (a promise in page data) holding a transportable class now loads that class before it resolves, and a class that cannot load fails only where its value is read. Before, the whole value resolved to `null`.
