---
'@ogygia/core': patch
---

`derive_id_salt` (`@ogygia/core/contract`) throws on a blank secret instead of returning the one salt every app would share; a build with a blank `OGYGIA_SECRET` still counts it as unset.
