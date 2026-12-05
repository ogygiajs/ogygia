---
'@ogygia/compiler': patch
---

In dev, a route file's create is read again as a create after the watcher's quiet window, so a create read before its folder landed lists that folder.
