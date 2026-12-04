---
'@ogygia/core': patch
---

In dev, a cookie a hook sets before `ogygia.handle()` runs is now reported as `cookie_set_before_handle`, since a plugin's own answer cannot send it.
