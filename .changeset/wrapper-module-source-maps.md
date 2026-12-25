---
'@ogygia/compiler': patch
---

A wrapper module (what an import with `wake` or `render` becomes) now sends a well-formed source map (version 3, no positions: its code has no source) instead of a blank `{ mappings: '' }`.
