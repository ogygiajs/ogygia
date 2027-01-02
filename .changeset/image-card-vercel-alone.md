---
'@ogygia/image': patch
---

With `encoder: vercel()` alone, a share card shown in `<Img>` on a page rendered on request is now the card's own PNG, not AVIF and WebP files that answer 500.
