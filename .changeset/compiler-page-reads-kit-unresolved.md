---
'@ogygia/compiler': patch
---

When `$app/state` and `$app/stores` do not resolve in the server build, it says that every server region looks its page up for that reason (`page_reads_kit_unresolved`).
