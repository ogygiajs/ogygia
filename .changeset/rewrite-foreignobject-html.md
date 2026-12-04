---
'@ogygia/rewrite': patch
---

Inside an svg `<foreignObject>` or math `<mi>`, a tag closed on itself now stays open, as the browser keeps it, for `hold`, `match` and the restore marks.
