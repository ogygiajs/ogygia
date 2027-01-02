---
'@ogygia/core': patch
---

With Kit's `inlineStyleThreshold` on, a region keeps its styles after a client navigation, and a hole no longer waits 5 seconds to paint. The disabled stylesheet link Kit leaves for a sheet it inlined was taken for the sheet itself.
