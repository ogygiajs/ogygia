---
'@ogygia/compiler': patch
---

A wrapper module (what an import with `wake` or `render` becomes) now sends a whole source map that points back to the file that imported it, instead of a blank one.
