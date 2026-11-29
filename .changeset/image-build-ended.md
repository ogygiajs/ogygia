---
'@ogygia/image': patch
---

A build hook that comes with no image run of its own (it has ended, it never started, or a newer app build replaced its build) now stops the build with `image_build_ended` instead of finishing without its image files.
