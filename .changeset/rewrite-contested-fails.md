---
'@ogygia/rewrite': patch
---

Elements that used to render may now fail with `rewrite_element_failed`: when the browser may build the markup around them differently from ogygia, they go out as ogygia rendered them.
