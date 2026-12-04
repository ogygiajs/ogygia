---
'@ogygia/machine': patch
---

New `nonces({ max })` is a bounded memory of one-use keys that refuses a new key when full, and `capability({ replay })` now keeps its nonces in it.
