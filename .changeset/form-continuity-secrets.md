---
'@ogygia/core': patch
---

Form continuity now never saves or restores a secret, such as a password, hidden, one-time-code or card field, or a field with `autocomplete` turned off.
