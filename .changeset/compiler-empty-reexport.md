---
'@ogygia/compiler': patch
---

The island walk now follows `export {} from './x'` (with a comment inside the braces too), so a module loaded only that way is island code from the start.
