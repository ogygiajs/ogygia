---
'@ogygia/postrender': patch
---

A page whose `content-security-policy` holds a nonce is no longer stored, so one visitor's nonce is never served to others.
