---
'@ogygia/compiler': patch
---

In dev, a route file's create is now read again as a create after the watcher's quiet window, so a create first read before its folder landed lists that folder. A route file event the watcher may have dropped is replayed as a change (with an add beside it for a create), so Vite still reloads what it loaded from the file, and a file deleted in the meantime is never replayed.
