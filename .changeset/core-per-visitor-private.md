---
'@ogygia/core': patch
---

An answer that read a per-visitor vary, such as a forced flag variant, is now private even when the app set `public, s-maxage`, with `max-age=0` unless the app itself said `private`.
