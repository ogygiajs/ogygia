---
'@ogygia/core': patch
---

Text or an element in a `<colgroup>` now closes it in the markup walk, as browsers do, and leaves the walk unsure, since browsers move it before the table.
