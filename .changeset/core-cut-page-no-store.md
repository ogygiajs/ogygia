---
'@ogygia/core': patch
---

A page the app's pass cut short before its headers went out now gets `no-store` (kept `private` if it was), even over a shared cache header; a later streamed cut keeps its headers, but postrender still never stores it.
