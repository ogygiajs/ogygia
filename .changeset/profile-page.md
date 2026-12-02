---
'@ogygia/devtools': minor
---

`profilePage(url)` from `@ogygia/devtools/report` records a page on the app's profiler from a Node script and returns the report; a locked, busy or missing profiler is a coded error, and the profiler key never leaves the page's origin (no redirect is followed, and `base` is a path on that origin).
