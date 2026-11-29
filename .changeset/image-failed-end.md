---
'@ogygia/image': patch
---

On SvelteKit 2, a build that cannot make an image no longer runs the adapter: before, the adapter published pages whose image URLs held the build's mark host although the build failed.
