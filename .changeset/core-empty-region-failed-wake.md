---
'@ogygia/core': patch
---

An empty region waiting on a visible wake no longer keeps an inline box after its wake fails, and one holding only silent elements such as style or script still gets a box to wake.
