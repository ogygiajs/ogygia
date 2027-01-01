---
'@ogygia/machine': patch
---

The boot ships 54 to 154 B less (gzip), by profile: machine's argument checks (`onRaise`, `priority`, cache `keep` and `stamp`, `slot()`, outbox `send`) run in dev and rules builds only.
