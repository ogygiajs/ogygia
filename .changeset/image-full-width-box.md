---
'@ogygia/image': patch
---

A `fullWidth` image given both a `width` and a `height` now reserves the box its files fill (a 1600×900 source asked for as 1200×630 gets 1600×840, not 1600×630), in `<Img>` and in `getImage()`'s `width` and `height`.
