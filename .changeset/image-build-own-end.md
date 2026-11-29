---
'@ogygia/image': patch
---

On SvelteKit 3, a builder asked for an app build again after one that failed its prerender no longer tries to make the images the failed prerender named, so a page mended in between builds.
