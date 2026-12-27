---
'@ogygia/machine': patch
---

`backoffAfter` draws a random number only when the policy has jitter, so a policy with none takes nothing from the random source, whether the wait is asked for as a module loads or later.
