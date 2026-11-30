---
'@ogygia/image': patch
---

A build, a dev server or the image maker uses a store or remote images folder named by an inherited `__OGYGIA_IMAGE_BUILD` only when it is inside a folder the image code owns (the image cache, the build's own temporary folder, or this user's owner-only `ogygia-image-<uid>` folder); any other is refused with a warning (`image_folder_refused`), its own folder is used instead, and nothing in the refused one is deleted or written.
With no build cache and a temporary folder that is not this user's alone, a build's end deletes a run in its own new temporary folder only while that folder is still this user's alone.
