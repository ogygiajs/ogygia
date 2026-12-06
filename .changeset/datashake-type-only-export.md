---
'@ogygia/datashake': patch
---

A helper re-exported as a type only (`export { type h } from`) beside an `export *` is now read from the module that exports its value, instead of from the type's module.
