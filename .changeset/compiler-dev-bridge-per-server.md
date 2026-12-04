---
'@ogygia/compiler': patch
---

In dev, each dev server's generated server modules now read their own server's compiler: with two `ogygia()` instances of one app root open at once (a dev restart opens the new one before the old closes), the older one no longer read the newest one's `og.$` factories.
