---
'@ogygia/router': patch
---

A streamed page no longer asks its page generator for more chunks after the visitor leaves, and a page or late region that throws after that no longer crashes a Node server with an unhandled rejection.
