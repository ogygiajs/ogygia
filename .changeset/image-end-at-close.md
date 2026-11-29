---
'@ogygia/image': patch
---

On SvelteKit 2, when another plugin's `writeBundle` fails a build after its prerender, the prerendered pages name real image files before the adapter runs: before, it published them with the build's mark host in their image URLs. If an image cannot be made either, both failures are said (`image_owed_end` says the image's) and the adapter does not run.
