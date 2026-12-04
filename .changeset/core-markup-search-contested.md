---
'@ogygia/core': patch
---

An end tag that only an open `<search>` keeps from closing is now read as contested, since browsers disagree on it, so no mark after it is trusted.
