---
'@ogygia/rewrite': minor
---

A sheet whose key has HTML whitespace (space, tab, line feed, form feed or carriage return) now fails its element (`rewrite_element_failed`). This includes a page sheet, which used to work when no `og-shadow` named it.
