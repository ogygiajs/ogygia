---
'@ogygia/content': patch
---

Closing the search while its worker still loads no longer ends the worker mid-load, which could break the page's network on Linux WebKit; the worker now ends as soon as it has loaded.
