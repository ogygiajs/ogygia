---
'@ogygia/postrender': patch
---

Requests that joined a render which proved the page per-visitor are stamped `private, no-store` too, so a CDN that caches by default never keeps one visitor's copy.
