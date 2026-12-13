---
'@ogygia/federation': patch
---

A peer answer whose body fails partway now counts as no answer: page, widget, mutation and server region reads try the next origin or report the peer unreachable, and `probePeer` keeps the page endpoint's answer with no catalog.
