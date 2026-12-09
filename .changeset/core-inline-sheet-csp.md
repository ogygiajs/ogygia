---
'@ogygia/core': patch
'@ogygia/federation': patch
---

An island's sheet inlined under Kit's `inlineStyleThreshold` now applies under a strict `style-src`: its hash joins the page's policy, as does a mounted fragment's inline styles.
