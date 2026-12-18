---
'@ogygia/machine': minor
---

`queue()`'s `budget.settle` option is removed, so a drain no longer waits a microtask after each start; drop `settle` from any budget.
