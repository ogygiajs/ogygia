---
'@ogygia/postrender': patch
---

An old build's deploy check, tried again after a failure, no longer writes its build over the marker a newer build stored since, so the newer build's instances do not evict and thaw again.
