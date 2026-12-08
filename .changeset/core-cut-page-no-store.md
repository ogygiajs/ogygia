---
'@ogygia/core': patch
---

A page the app's pass cut short (a cancelled request, an element it could not render) now goes out `no-store`, even when its load set a shared cache header.
