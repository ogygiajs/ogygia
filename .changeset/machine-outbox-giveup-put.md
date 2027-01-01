---
'@ogygia/machine': patch
---

An outbox's send is over before `giveUp` hears it, so a put of the same id from `giveUp` is a new send instead of joining the ended one and being lost.
