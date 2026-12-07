---
'@ogygia/datashake': patch
---

An `import type` or `export type … from` a path that does not resolve no longer makes an island ship all of `page.data`; a type-only import never loads a module.
