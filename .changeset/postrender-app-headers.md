---
'@ogygia/postrender': patch
---

A stored page keeps the headers the page set (`content-language`, a hash-based `content-security-policy`, its own `cache-control`, which wins over `public, s-maxage`), and a page whose `content-security-policy` holds a nonce is no longer stored.
