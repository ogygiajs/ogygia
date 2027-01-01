---
'@ogygia/core': patch
'@ogygia/postrender': patch
---

A tag evict the backend refused, or never answered, now hides only the stored pages that carry that tag on this server, not every page rendered before it. Each stored page now records its tags (a new optional `tags` field on stored leaves). A page stored by an earlier version records none, and a failed tag evict still hides it whatever its tags.
