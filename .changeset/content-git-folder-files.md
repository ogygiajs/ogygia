---
'@ogygia/content': patch
---

`loader.git()` now picks a checkout's files with the collection's own `page` and `meta` patterns, so a checkout of an ogygia docs site yields its pages instead of nothing.
