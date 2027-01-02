---
'@ogygia/flags': patch
---

`flags_not_wired` names both of its causes: `flags.owner` missing from the handle, and a flag read before `ogygia.handle()` runs.
