---
'@ogygia/core': patch
---

A cookie a server island sets with `event.cookies.set` now reaches its answer and keeps that render out of every cache, and one set in a batch throws `cookie_after_answer`.
