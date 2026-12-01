---
'@ogygia/compiler': patch
---

The `barrels_option_removed` message is gone: `ogygia({ barrels })` now fails the build with `option_unknown`, whose page names `barrels()` from `@ogygia/barrels`.
