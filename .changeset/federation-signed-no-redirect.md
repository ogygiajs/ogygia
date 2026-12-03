---
'@ogygia/federation': patch
---

Requests to a peer (page and widget reads, posts, thaw notices) no longer follow redirects, so their signature and the visitor's claims reach only the peer: a redirect is a failed hop (a 502), said as `federation_peer_answer_invalid` with the peer and the status.
