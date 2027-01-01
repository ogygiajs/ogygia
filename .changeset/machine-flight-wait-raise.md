---
'@ogygia/machine': patch
---

Under a `retry` policy, a priority raise made in the wait between tries no longer calls the listener of the try that already failed: a try's `onRaise` listeners are let go when it ends.
