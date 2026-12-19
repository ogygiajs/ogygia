---
'@ogygia/compiler': patch
---

A build whose source has one large import or barrel cycle no longer hangs: the registry check and the barrel export walk visit each module of the cycle once instead of once per path into it.
