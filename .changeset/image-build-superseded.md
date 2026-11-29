---
'@ogygia/image': patch
---

An app build started on one builder while another of it may still write or publish the same pages (it compiles, prerenders, makes its images, adapts, or a watch rebuild of it ran) now stops with `image_build_running`, and the other goes on: before, one of the two could publish pages whose image URLs held the build's mark host. One started after the other finished, or failed before its adapter, works as before.
