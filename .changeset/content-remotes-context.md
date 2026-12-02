---
'@ogygia/content': patch
---

A `query`-mode `nav`, `meta` or `page` remote from `remotes(site)` reads in the read context the site's own `context` option derives from the request, so a preview request sees its drafts. A prerendered remote still reads the public projection.
