---
'@ogygia/core': minor
---

Every `<ogygia-region>` the server writes is now `display: contents`, so it takes no box and its elements lay out as the parent's own; an app that set this itself can drop that CSS.
