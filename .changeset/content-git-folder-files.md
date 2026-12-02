---
'@ogygia/content': patch
---

`import.meta.og.loader.git()` globs the files `folder()` reads by default (`+doc.svx` / `index.svx` pages and `+meta.json` sidecars) as well as every `.md` file, so a checkout of an ogygia docs site (for example an older tag, as a version) yields its pages instead of nothing.
