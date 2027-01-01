---
'@ogygia/machine': patch
---

`queue()` with `budget.ms: 0` now posts the steps for every free place together, ahead of work a start asks for; each step still takes the head of the line when it runs.
