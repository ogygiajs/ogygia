---
'@ogygia/content': patch
---

`remotes(site)` and `site.search` use the `base` given to `site({ base })` when none is passed, instead of making root hrefs.
