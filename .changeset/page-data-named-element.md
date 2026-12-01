---
'@ogygia/core': patch
'@ogygia/rewrite': patch
'@ogygia/devtools': patch
---

A page with an element whose `id` (or a form's, img's, embed's or object's `name`) is one of the data ogygia keeps on the window, such as `<div id="__og_sheets">` or `<div id="__og_rendered">`, no longer stops the restorer, an answer's restore, the morph or the devtools' read of the restore log with a `TypeError`, in browsers and in DOMs that make such an element the window's own property (happy-dom): that data is read only as the window's own property, and only when it has its expected shape.
