---
'@ogygia/machine': patch
---

New `nonces({ max })`: a bounded memory of one-use keys that refuses a new key when full and never forgets a live one. `capability({ replay })` keeps its nonces in it.
