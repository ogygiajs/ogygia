---
'@ogygia/machine': patch
---

The boot ships 104 to 208 B less (gzip), by profile: machine's argument checks (`onRaise`, `priority`, cache `keep` and `stamp`, `every()`, `timeout()`, `slot()`, outbox `send`) run in dev and rules builds only.
