---
'@ogygia/core': patch
---

A baked held region whose client value differs from the one the server rendered now shows the client's value: the server writes the rendered value's address and version on the element, and the element judges against that.
