---
'@ogygia/image': patch
---

On SvelteKit 3, a watch rebuild after a first build that failed its prerender no longer hangs: it makes the images that prerender named, then goes on to the adapter. An image of them that cannot be made is warned about (`image_owed_end`) and stops the rebuild only if a page still names it, and the images that were made keep their names.
