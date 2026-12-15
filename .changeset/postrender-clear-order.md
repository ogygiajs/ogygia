---
'@ogygia/postrender': patch
---

A visitor who asks for a page after `invalidate()` answered never gets the page from before it, even when the store answers calls out of order.

The page rendered after `invalidate()` stays stored, instead of being deleted by an older render's write or evict that lands after it.
