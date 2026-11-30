---
'@ogygia/image': patch
---

A build deletes its notes folder at its end only when that folder is a real folder right under a runs folder the image code owns: the image cache's, or with no build cache this user's own owner-only folder in the system's temporary folder (`ogygia-image-<uid>/runs`); any other folder named by an inherited `__OGYGIA_IMAGE_BUILD`, or one reached through a link, is kept, and the build warns (`image_run_kept`) and goes on.
A notes folder that cannot be deleted at a build's end no longer replaces the build's own image error: the build warns (`image_run_kept`) and goes on.
With no build cache, a Kit 3 watch rebuild no longer leaves an empty temporary folder behind.
