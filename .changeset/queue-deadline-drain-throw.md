---
'@ogygia/machine': patch
---

A queue job pushed with a deadline now goes stale at it even when its push's drain throws on a rule (`priority`, `ready`, `holds`), instead of waiting past it.
