---
'@ogygia/core': patch
---

A region on a `csr = false` page whose app sets no public env variable now reads an empty env without a `kit_env_missing` warning: the server writes the empty env as its answer.
