---
'@ogygia/compiler': patch
---

A long `vite build --watch` session no longer keeps the source of every module the island walk ever read: the walk keeps a hash per file, and only for the files the last build read.
