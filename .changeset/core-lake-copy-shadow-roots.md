---
'@ogygia/core': patch
---

A `remount="cache"` or `remount="swr"` lake's kept copy now keeps the open declarative shadow roots of its server HTML, so a remounted lake no longer shows their hosts empty.
