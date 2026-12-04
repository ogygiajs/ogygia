---
'@ogygia/core': patch
---

A formatting element's end tag with an open `<dialog>` inside it now makes the markup walk contested, since Firefox copies the element around the dialog.
