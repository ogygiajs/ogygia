---
'@ogygia/compiler': patch
'@ogygia/core': patch
---

The server build marks every compiled snippet and `createRawSnippet`, so an island prop holding an empty snippet crosses, and a callback is refused without running on the server.
