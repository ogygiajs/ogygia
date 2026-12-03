---
'@ogygia/core': patch
---

A cached region (a hole with `maxAge`) never serves one visitor's page data to another: one that reads `page.data` is kept only for visitors whose page data is the same, and never when its page lookup failed, and one that reads no page data no longer carries the page data asked for by another region's islands in the same batch. Before, a region could be served to the next visitor with the previous visitor's page data (the second region in a batch, a visitor with no cookies whose layout sets the locale from `accept-language`, or a region that reads no page data batched beside one whose islands do). A region that reads `page.data` now looks its page up on a cache hit too.
