---
'@ogygia/flags': patch
---

A `flags.catalog.json` or flags inventory that is not valid JSON now fails with `flags_catalog_unreadable`, naming the file and how to fix it, instead of a bare `SyntaxError`.
