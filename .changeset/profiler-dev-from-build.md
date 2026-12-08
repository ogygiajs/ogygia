---
'@ogygia/devtools': patch
---

The profiler skips its login only on the Vite dev server: a build made or started with `NODE_ENV=development` now asks for the key and keeps the source peek closed.
