---
'@ogygia/core': patch
---

Each island's code download now starts in a task of its own, never in the task that asked for it, so a page with many `load` or on-screen regions no longer runs every island's start-up (graph links, wire classes) in one task that could pass 50 ms on a slow device. A region that leaves the page while its answer waits for a download slot no longer sends the request.
