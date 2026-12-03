---
'@ogygia/compiler': patch
---

A module imported as text (`?raw`, `?url`, `?inline`, `?worker`, `?sharedworker`) runs no macro and no markdown step, so importing a markdown page `?raw` no longer fails the build with `macro_in_markup`.
