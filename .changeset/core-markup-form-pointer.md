---
'@ogygia/core': patch
---

The tag walk keeps the form the parser remembers: a later `<form>` is ignored until `</form>`, a form in a table closes at once, and `</form>` with elements open takes the form out.
