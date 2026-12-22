---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

A stylesheet an island file's load brings is claimed by URL from the list the build gives that file, so two islands loading at once keep only their own sheets, and an island sharing an already-loaded sheet keeps it.
