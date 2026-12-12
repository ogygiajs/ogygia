---
'@ogygia/core': patch
---

Each island's code download now starts in its own task, so a page with many `load` or on-screen regions no longer runs every island's start-up in one long task.
A region that leaves the page while its answer waits for a download slot no longer sends the request.
