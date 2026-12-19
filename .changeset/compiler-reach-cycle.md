---
'@ogygia/compiler': patch
---

A build whose source has one large import cycle, or a ring of barrel files, no longer hangs: the registry check and the barrel export walk visit each module of the cycle about once instead of once per path into it.
