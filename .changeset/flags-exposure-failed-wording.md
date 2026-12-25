---
'@ogygia/flags': patch
---

`flags_exposure_failed` no longer says events were given up after retries when they were dropped before any send, such as a sink's buffer that throws: the warning now says the events were dropped, and its details say which case it was.
