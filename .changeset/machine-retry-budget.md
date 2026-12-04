---
'@ogygia/machine': patch
---

`policy()` takes a `budget: { share, floor }`, and `retryBudget(policy)` keeps its count for the senders that share it, so many senders failing at once retry a little instead of each retrying as much as one alone would.
