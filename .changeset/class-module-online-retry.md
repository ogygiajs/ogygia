---
'@ogygia/core': patch
---

A region whose transportable class module fails to download while the browser is online now tries again after 0.5 s and 1 s, as its island code does, instead of staying asleep until a reload; a class module the server answered for (a 404) still gives up at once, and once its tries run out the region says `transportable_class_missing` once, as before, with the failed download as its cause.
