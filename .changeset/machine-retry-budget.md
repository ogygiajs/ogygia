---
'@ogygia/machine': patch
---

`policy()` takes a `budget: { share, floor, window }`, and `retryBudget(policy)` keeps its count for the senders that share it, so many senders failing at once retry a little instead of each retrying as much as one alone would; tries older than `window` ms are forgotten, and a retry that got its answer is handed back with `answered(spent)` (what `retry()` returned), once, so a later failure gets its retries back.
