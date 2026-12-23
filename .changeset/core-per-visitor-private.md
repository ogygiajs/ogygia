---
'@ogygia/core': patch
---

An answer that read a per-visitor vary is now private, page store or not, even when the app set `public, s-maxage`; it gets `max-age=0` unless the app itself said `private`. Before, a forced flag variant left public.
