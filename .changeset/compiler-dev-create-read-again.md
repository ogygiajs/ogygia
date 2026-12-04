---
'@ogygia/compiler': patch
---

In dev, a new route file whose create the watcher reported before its write landed is now listed once it lands: the read ogygia makes again after the watcher's quiet window now lists the folders again for a create (it read the file only), and the event it replays to the dev server is the create it was, not a change.
