---
'@ogygia/core': patch
---

When the server answers a batch of regions with a server error, each region counts it as its own failed try and retries on its usual schedule, instead of every region asking again on its own at once.
