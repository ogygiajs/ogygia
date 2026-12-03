---
'@ogygia/federation': patch
---

Requests to a peer (page and widget reads, posts, thaw notices) no longer follow redirects, so their signature and the visitor's claims reach only the peer. A redirect now fails the request: a page read or a post answers 502, a widget shows its error card, and a thaw notice is retried and then reported as not delivered.
