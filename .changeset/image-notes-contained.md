---
'@ogygia/image': patch
---

A build, a dev server or Kit's prerender notes prerendered images in a file named by an inherited `__OGYGIA_IMAGE_BUILD` only when it is in a run folder right under a runs folder the image code owns; any other is refused with a warning (`image_run_refused`), nothing is written or made there, and the build notes in a run of its own (a prerender handed it names its images by the endpoint's URLs).
A separate process a build or dev server starts in the app (a test runner's fork, a script) now uses the app's own image cache store it inherits, found where the working folder keeps its cache, instead of warning `image_folder_refused` and making its images again in a temporary store.
