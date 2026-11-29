---
'@ogygia/image': patch
---

On SvelteKit 2, when another plugin's `writeBundle` fails a build after its prerender, the prerendered pages name real image files before the adapter runs: before, it published them with the build's mark host in their image URLs.
