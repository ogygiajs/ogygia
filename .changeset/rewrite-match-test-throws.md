---
'@ogygia/rewrite': patch
---

A `match`, `hold` or `holdContent` test that throws now fails only the element it was asked about, with `rewrite_element_failed`, instead of the whole response.
