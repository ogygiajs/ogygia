---
'@ogygia/flags': patch
---

`flags_exposure_failed` no longer says events were given up after retries when nothing retried them, such as a sink's buffer that throws: the warning now says some events may have been dropped, and its details say which case each adapter label means.
