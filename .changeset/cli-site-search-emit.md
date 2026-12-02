---
'@ogygia/cli': patch
---

`ogygia site init` writes `docs.emit.search()` with no options for a site mounted under a prefix, as `emit.search` takes none.
