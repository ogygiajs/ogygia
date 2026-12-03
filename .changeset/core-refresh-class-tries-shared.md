---
'@ogygia/core': patch
---

A region that wakes during a soft refresh no longer downloads a transportable class again after the refresh just gave it up: the page takes the refresh's tries and says it once.
