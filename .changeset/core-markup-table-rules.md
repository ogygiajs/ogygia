---
'@ogygia/core': patch
---

The markup walk now follows the browser for tables, lists, forms and `<body>`: a `<td>` outside any table is ignored, and a `<form>` inside a form is ignored.
