---
'@ogygia/postrender': patch
---

`start_emulator` closes everything it opened when its start fails: an edge port already taken no longer leaves its origin server listening.
