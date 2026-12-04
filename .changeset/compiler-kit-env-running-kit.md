---
'@ogygia/compiler': patch
---

On Kit 2, regions read the public env of the Kit copy that runs `sveltekit()` (the one Kit's `$app` alias names), not a second copy the app root resolves, whose env stays empty.
