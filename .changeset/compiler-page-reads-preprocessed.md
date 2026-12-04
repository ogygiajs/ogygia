---
'@ogygia/compiler': patch
---

With `datashake()`, a region whose component gets a page read from a Svelte preprocessor now looks its page up: the build reads each component after the app's markup and script preprocessors.
