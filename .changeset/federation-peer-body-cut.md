---
'@ogygia/federation': patch
---

A peer answer whose body fails partway now counts as no answer: a server region's hole asks the next origin instead of failing, and `probePeer` keeps the page endpoint's answer with no catalog instead of rejecting.
