---
'@ogygia/core': patch
---

A page's failing regions share one retry budget, so ten regions failing for good send at most twelve requests instead of thirty, while regions in a short server blip all still fill.
