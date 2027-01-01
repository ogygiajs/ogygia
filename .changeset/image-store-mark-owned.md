---
'@ogygia/image': patch
---

The image store writes its "in use" mark before it answers or returns from a keep, so nothing removing the folder right after can race that write.
