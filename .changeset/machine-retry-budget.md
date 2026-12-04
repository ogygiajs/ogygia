---
'@ogygia/machine': patch
---

`policy()` takes a `budget`, and `retryBudget(policy)` shares it across senders, so many senders failing at once retry a little instead of each retrying fully.
