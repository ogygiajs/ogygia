---
'@ogygia/machine': patch
---

A `stage()` whose build gives `STALE` now ends at once: its discard steps run, newest first, and `ready` is `STALE`, instead of waiting for the owner's close.
