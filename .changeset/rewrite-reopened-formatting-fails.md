---
'@ogygia/rewrite': patch
---

A matched or held element that the browser closes at the end tag of a `<b>` it opened again (after `<p><b>x</p>`) now fails with `rewrite_element_failed`, and the elements after it still render.
