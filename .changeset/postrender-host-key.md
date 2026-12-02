---
'@ogygia/postrender': patch
---

A stored page is served only on the host it was rendered for: a request for the same path on another host renders its own page instead of getting the first host's.
