---
'@ogygia/federation': patch
---

Requests to a peer no longer follow redirects, so their signature and the visitor's claims reach only the peer, and a redirect now fails the request.
