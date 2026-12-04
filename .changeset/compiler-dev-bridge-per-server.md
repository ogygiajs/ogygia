---
'@ogygia/compiler': patch
---

In dev, two `ogygia()` instances of one app root open at once (a restart opens the new one before the old closes) now each read their own compiler's `og.$` factories, not the newest one's.
