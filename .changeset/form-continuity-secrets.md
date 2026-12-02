---
'@ogygia/core': patch
---

Form continuity never saves or restores a secret: password and hidden inputs, and fields whose `autocomplete` is `off` (their own or their form's), `current-password`, `new-password`, `one-time-code` or a `cc-` card field.
