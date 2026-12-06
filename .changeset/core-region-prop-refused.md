---
'@ogygia/core': minor
---

Behavior change: a held or server region's prop that is a function, or a store with methods ogygia cannot rebuild, is now refused, naming the region and the prop, instead of the region quietly losing its endpoint.
