---
'@ogygia/image': patch
---

An `ops` value sharp cannot use (`{ blur: -1 }`, `{ tint: 'x' }`) now fails the build with `image_option_invalid`, naming the operation and what it must be, instead of a misleading `image_decode_failed` or a 500 when the page is asked for.
