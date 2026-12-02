---
'@ogygia/postrender': minor
---

`@ogygia/postrender` now depends on `@ogygia/datashake`, and its `plugin_needs_plugin` build error asks for `datashake()` from `@ogygia/datashake/vite`; change your dependency and import as the `@ogygia/datashake` entry shows.
