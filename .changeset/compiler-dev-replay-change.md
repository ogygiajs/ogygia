---
'@ogygia/compiler': patch
---

In dev, a route file event the watcher may have dropped is replayed as a change, plus an add for a create, so Vite still reloads what it loaded from the file.
