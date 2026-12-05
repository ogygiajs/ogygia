---
'@ogygia/core': patch
---

An ogygia URL whose path Kit would read as a route (a `[param]`, a `(group)` or an empty segment) now keeps its path after Kit's prefix, instead of throwing Kit's missing-parameter error.
