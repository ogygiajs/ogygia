---
'@ogygia/core': minor
---

Every `<ogygia-region>` the server writes is now `display: contents`: it takes no box, its elements lay out as the parent's own, and CSS setting the wrapper's margin or size, or its display without `!important`, no longer applies.
