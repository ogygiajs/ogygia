---
'@ogygia/content': patch
---

`import.meta.og.regions()` called in a `.svelte` component's script warns `content_regions_in_component` at build, as `loader.*` does, instead of being left as written and failing when it runs. Both warnings now fire only for a real call in a component's script, never for a file that merely shows the call (a code example in a markdown page, a JSON file). A call in a markdown page's script fails the build with `macro_in_markup`, once.
