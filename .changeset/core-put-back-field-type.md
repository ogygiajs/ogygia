---
'@ogygia/core': patch
---

A failed hydrate's put-back carries what the visitor typed by the server field's type, so a component that changed the field's type before it threw no longer drops the text.
