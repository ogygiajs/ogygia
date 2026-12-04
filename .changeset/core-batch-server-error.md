---
'@ogygia/core': patch
---

When the server answers a batch of regions with a server error or a 429, the batch counts as one failed try and its regions ask again together as one batch, instead of every region asking again on its own at once.
