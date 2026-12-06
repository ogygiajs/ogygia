---
'@ogygia/datashake': patch
---

A helper whose module declares the same name inside a TypeScript namespace is read from the module's real export, not from the namespace's.
