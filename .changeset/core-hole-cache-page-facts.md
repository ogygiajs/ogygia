---
'@ogygia/core': patch
---

A cached region (a hole with `maxAge`) that reads `page.data` is now kept only for visitors whose page data is the same, and never when its page lookup failed: before, a region could be served to the next visitor with the previous visitor's page data (the second region in a batch, or a visitor with no cookies whose layout sets the locale from `accept-language`). Such a region now looks its page up on a cache hit too.
