---
'@ogygia/content': patch
---

`import.meta.og.regions()` called in a `.svelte` component's script now warns `content_regions_in_component` at build, instead of failing when it runs.
