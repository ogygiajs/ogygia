---
"@ogygia/federation": patch
---

A peer read whose request ends while it asks a second origin, after the first answered 500 or above, now ends quietly instead of logging `federation_peer_answer_invalid`.
