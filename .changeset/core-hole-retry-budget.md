---
'@ogygia/core': patch
---

A page's regions that failed to load wait for one try together, and its answer, however slow the server is to come back, lets the rest ask again a moment apart: ten regions failing for good send at most twelve requests instead of thirty, ten regions in a short server blip all still fill, a region the page's try went to that sends nothing (it waits to be seen or clicked, or left the page) hands the try back at once, and a region that fails alone, even minutes after an outage, keeps all of its retries.
