---
'@ogygia/image': patch
---

Under `vite build --watch`, the prerendered pages of a build that could not make an image are removed from the build output if they still hold that build's mark host, so no later rebuild publishes them.
