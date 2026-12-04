---
'@ogygia/core': patch
---

A region that failed to load waits a random part of its retry time, so the regions of a page that failed together no longer all ask the server again at the same moment.
