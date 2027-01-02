---
'@ogygia/router': patch
---

The data a table-wide `load` returns (`routes(table, { load })`) is now typed in `App['/path']['data']` and in every layout's, as it always was at run time.
