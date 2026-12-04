---
'@ogygia/compiler': patch
---

The island walk now follows `export {} from './x'`, so a module loaded only that way is island code from the start.
