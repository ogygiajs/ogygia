---
'@ogygia/compiler': patch
---

In dev, a new route file whose add the watcher dropped is now listed when a sibling's create, first read before the folder landed, is read again after the watcher's quiet window: that second read lists the folders again, and the event replayed to the dev server is the strongest one the server heard of the file (a create over a change). A delete ends the file's pending second read, so a deleted file is never replayed.
