---
'@ogygia/core': minor
---

Every `<ogygia-region>` the server writes is now `display: contents`: it takes no box, its elements lay out as the parent's own, and CSS setting the wrapper's display, margin or size no longer applies.
