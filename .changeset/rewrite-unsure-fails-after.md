---
'@ogygia/rewrite': patch
---

From the first point where the browser may build the page differently from ogygia (such as a `</b>` that carries an element out past a `<div>`), every matched or held element open there or after it fails with `rewrite_element_failed`.
