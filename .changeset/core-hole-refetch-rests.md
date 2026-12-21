---
'@ogygia/core': patch
---

A server island whose refetch fails or is refused while an answer for its address is up keeps it and rests: no `failed` mark, no `holeFailed`, no production warning. A re-minted one now retries its new address.
