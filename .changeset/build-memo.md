---
'ogygia': minor
'@ogygia/compiler': minor
---

New `memo(key, make)` from `ogygia/memo`: bytes a build makes once (a prerendered share card, a rendered chart) are kept in `node_modules/.ogygia/memo/` by a key you name, read back on every later build without running `make`, shared by every caller of one key while they are made, never kept when `make` fails, and made again when an entry on disk is damaged.
