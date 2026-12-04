---
'@ogygia/core': patch
---

A cached region (a hole with `maxAge`) that reads `page.data` is now kept only for visitors with the same page data, and never after a failed lookup, so one visitor's data never reaches another.
