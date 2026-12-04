---
'@ogygia/compiler': patch
'@ogygia/datashake': patch
---

With `datashake()`, a page read that a Svelte preprocessor adds to a component now counts, so its server region looks its page up instead of rendering without `page.data`.
