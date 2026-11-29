---
'@ogygia/image': patch
---

A second app build started on one builder while an older one still makes its image files now waits for it, and an older watch rebuild that has not made its files stops with `image_build_superseded` instead of hanging or writing into the newer build.
