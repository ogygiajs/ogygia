---
'@ogygia/compiler': patch
---

A region that imports Kit's runtime (`$app/paths`, `$app/server`, `$app/state`) or ogygia's own server code no longer counts as reading its page because some other region does; it looks its page up only when its own render reads it.
