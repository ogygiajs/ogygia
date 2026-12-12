---
'@ogygia/core': patch
---

Each island's code download now starts in its own task, so a page with many `load` or on-screen regions no longer runs every island's start-up in one long task.
