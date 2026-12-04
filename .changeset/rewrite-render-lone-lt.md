---
'@ogygia/rewrite': patch
---

A render whose HTML ends in a lone `<` now fails with `rewrite_element_failed`, since the page text after it could join it into a tag.
