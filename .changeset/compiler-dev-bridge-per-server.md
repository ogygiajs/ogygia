---
'@ogygia/compiler': patch
---

In dev, each dev server's generated server modules now read their own server's compiler: with two dev servers of one app open at once (a restart, or one process serving two), the older one no longer read the newest one's `og.$` factories.
