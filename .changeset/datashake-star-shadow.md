---
'@ogygia/datashake': patch
---

A helper behind `export *` reads all of `page.data` when the module exports that name itself, through `export * as`, or from two stars, instead of trusting the wrong module's reads.
