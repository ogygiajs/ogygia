---
'@ogygia/core': patch
---

Form continuity never saves or restores a secret: password and hidden inputs, and fields whose `autocomplete` is `off` (their own, or their form's unless theirs is exactly `on`), `current-password`, `new-password`, `one-time-code` or a `cc-` card field; the docs now also say a form is only restored into islands that wake within 5 seconds of the return.
