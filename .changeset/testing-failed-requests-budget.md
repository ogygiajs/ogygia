---
'@ogygia/testing': patch
---

The `failedRequests` budget line counts every failed request of a recorded session, not only those among its twelve slowest, so a budget a quick failed request used to slip past now fails.
