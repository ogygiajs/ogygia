---
'@ogygia/machine': patch
'@ogygia/core': patch
---

A policy with no jitter takes nothing from the random source: `backoffAfter` and a page's hole retries draw a random number only when there is jitter to spread, whether the wait is asked for as a module loads or later.
