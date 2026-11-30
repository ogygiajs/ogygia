---
'@ogygia/image': patch
---

On SvelteKit 3, a watch rebuild after a first build that failed to compile no longer publishes pages whose image URLs hold the build's mark host: a page that names a file no build made stops the rebuild with `image_watch_rebuild`.
