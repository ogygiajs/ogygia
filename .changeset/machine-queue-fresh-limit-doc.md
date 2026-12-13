---
'@ogygia/machine': patch
---

The `queue()` README now says that, without `defer` or `settle`, a push after a drain ended in the same task begins a new drain with a fresh time limit.
