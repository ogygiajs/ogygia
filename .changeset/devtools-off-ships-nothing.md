---
'@ogygia/devtools': patch
---

`devtools({ dock: false, profiler: false })` no longer ships the profiler's beacon and its runtime hooks: with both off, the build is the same as without `devtools()`.
