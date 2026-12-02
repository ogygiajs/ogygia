---
'@ogygia/content': patch
---

`import.meta.og.loader.git()` globs the checkout's markdown files (`.md`, `.svx`) and `+meta.json` sidecars, and the collection's own `page` and `meta` patterns pick its files from them, so a checkout of an ogygia docs site (for example an older tag, as a version) or a folder with its own `page` pattern yields its pages instead of nothing. A file the patterns do not name is left out.
