---
'@ogygia/image': patch
---

A build deletes its notes folder at its end only when that folder sits right under the image cache's `runs` folder; any other folder named by an inherited `__OGYGIA_IMAGE_BUILD` is kept, and the build warns (`image_run_kept`) and goes on.
A notes folder that cannot be deleted at a build's end no longer replaces the build's own image error: the build warns (`image_run_kept`) and goes on.
With no build cache, a Kit 3 watch rebuild no longer leaves an empty temporary folder behind each time.
