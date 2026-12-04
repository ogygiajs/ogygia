---
'@ogygia/datashake': patch
'@ogygia/compiler': patch
---

A server region whose tree imports only `navigating` or `updated` from `$app/state` or `$app/stores` no longer looks its page up on every request: datashake now tells a module that takes no page from Kit apart from one it never read.
