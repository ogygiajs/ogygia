---
'@ogygia/core': patch
---

On WebKit, a lazy file the server answers with a 404 on its retry no longer leaves the loader stuck or asks for a reload: it fails for that file only, as on Chromium and Firefox.
