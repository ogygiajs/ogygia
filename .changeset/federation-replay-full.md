---
'@ogygia/federation': patch
---

A captured signed federation call is refused when sent again inside its window, however many calls came between: a full replay memory now refuses new calls with a 401 and `federation_replay_full` instead of forgetting old ones.
