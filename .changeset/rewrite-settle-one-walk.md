---
'@ogygia/rewrite': patch
---

Settle and the render-result check now read a render in one walk, so settle runs up to about a quarter faster and the check reads a render exactly as settle emits it.
