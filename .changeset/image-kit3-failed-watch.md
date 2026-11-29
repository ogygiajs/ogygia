---
'@ogygia/image': patch
---

On SvelteKit 3, a watch rebuild after a first build that failed its prerender no longer hangs: it makes the images that prerender named, then goes on to the adapter.
