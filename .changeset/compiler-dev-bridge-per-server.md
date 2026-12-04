---
'@ogygia/compiler': patch
---

In dev, each dev server's server modules now read their own server's compiler, so with two dev servers of one app open, the older no longer reads the newer one's `og.$` factories.
