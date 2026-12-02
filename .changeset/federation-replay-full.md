---
'@ogygia/federation': patch
'@ogygia/machine': patch
---

A captured signed federation call is refused when sent again inside its window, however many calls came between: a full replay memory now refuses new calls with `federation_replay_full` instead of forgetting old ones (both kinds of signature share one memory, `nonces()` in `@ogygia/machine`).
