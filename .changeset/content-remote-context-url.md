---
'@ogygia/content': patch
---

A site `context` that reads the request's `url` for a query remote (whose URL is the remote's endpoint, not the page) warns `content_remote_context_url` in dev, instead of quietly reading no context.
