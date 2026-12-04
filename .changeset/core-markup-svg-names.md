---
'@ogygia/core': patch
---

The tag walk no longer lets an HTML table or form tag close an svg or math element of the same name, and it reads a `<table>` inside a table the way the parser does.
