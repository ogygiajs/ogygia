---
'@ogygia/content': patch
---

`import.meta.og.regions()` in a component or a markdown page warns `content_regions_in_component` at build, as `loader.*` does, instead of being left as written and failing when it runs. `loader.*` in a markdown page now warns too.
