---
'@ogygia/machine': patch
---

A `queue()` budget `yield` that calls `resume` and then throws is now reported, and jobs still waiting start when the drain next resumes, instead of staying idle until the next push.
