---
'@ogygia/compiler': patch
---

The build's `island_marks_missed` head check no longer stops a build on a minified name that shadows Svelte's client runtime, and it now sees a deep or dynamic import of it.
