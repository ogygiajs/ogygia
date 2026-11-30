---
'@ogygia/image': patch
---

A build deletes its notes folder at its end only when that folder sits right under the image cache's `runs` folder; any other folder named by an inherited `__OGYGIA_IMAGE_BUILD` is kept, and the build warns (`image_run_kept`) and goes on.
