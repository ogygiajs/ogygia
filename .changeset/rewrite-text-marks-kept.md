---
'@ogygia/rewrite': patch
---

A render that drops the HTML comments ogygia puts around text children now fails that element with `rewrite_marks_lost` instead of restoring it wrong.
