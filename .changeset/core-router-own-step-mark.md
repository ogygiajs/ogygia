---
'@ogygia/core': patch
---

After a guard cancels a Back or Forward, the router's own step back carries its mark, so quick Backs and Forwards never get it judged as the visitor's or ask the guard about it.
