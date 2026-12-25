---
'@ogygia/flags': patch
---

`og-a` keeps a sticky assignment whose name has no `:`, such as `exp/hero`, and no longer drops an entry because no flag declares its name, so a deleted flag's entry ages out after `idleWeeks`.
