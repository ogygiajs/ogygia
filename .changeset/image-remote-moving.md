---
'@ogygia/image': patch
---

A `.gif` named by `remoteImage()` now keeps its motion (WebP files, with a still for visitors who ask for less motion), and any moving remote image asked for as AVIF, PNG or JPEG is its first frame instead of every frame stacked in one tall picture.
