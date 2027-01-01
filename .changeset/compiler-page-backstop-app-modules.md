---
'@ogygia/compiler': patch
---

The build's `island_marks_missed` page check now counts every `$app/*` module the island walk counts as a page read, such as `$app/forms`, not only the ones with a shim.
