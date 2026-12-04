---
'@ogygia/core': patch
---

A page's regions that failed to load wait for one try together, and the first answer lets them all ask again: ten regions failing for good send at most twelve requests instead of thirty, ten regions in a short server blip all still fill, and a region that fails alone, even minutes after an outage, keeps all of its retries.
