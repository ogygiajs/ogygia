---
'@ogygia/router': patch
---

A streamed page's generator now ends when the visitor leaves, so its `finally` runs (a database cursor is closed); a throw from that `finally` is reported as `request_cleanup_failed`.
