---
'@ogygia/devtools': patch
---

A production profiler whose secret is under 16 bytes answers `/__profiler` with a plain 404 that says so, instead of passing the request to the app.
