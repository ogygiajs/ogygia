---
'@ogygia/flags': patch
---

`flags_exposure_failed` no longer says events were given up after retries when nothing retried them: it now says some events may have been dropped, and its details say what each adapter label means.
