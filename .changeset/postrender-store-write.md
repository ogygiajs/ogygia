---
'@ogygia/postrender': patch
---

A store write that fails is no longer reported as `stored`, and a store whose reads work while its writes fail is warned about once, not on every write.
