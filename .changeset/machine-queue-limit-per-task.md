---
'@ogygia/machine': patch
---

A `queue()` with `budget.settle` no longer restarts its time limit for jobs pushed in a drain's last microtask, so one task cannot run past `budget.ms` that way.
