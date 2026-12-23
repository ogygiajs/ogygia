---
'@ogygia/core': patch
---

A remounted `remount="swr"` lake now wakes the islands in its kept copy at once, even offline or while its refresh retries; the refresh still lands later and updates them in place.
