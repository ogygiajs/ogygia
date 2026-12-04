---
'@ogygia/compiler': patch
---

ogygia reads Kit's version, internal paths and public env from the Kit copy that runs `sveltekit()`, not a second copy the app root resolves, whose env stays empty.
