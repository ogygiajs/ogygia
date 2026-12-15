---
'@ogygia/postrender': patch
---

A visitor who asks for a page after `invalidate()` answered never gets the page from before it, even when the store answers calls out of order.

A page rendered after `invalidate()` is no longer reported stored and then deleted by an older write or evict that lands after it: a render that ends while an evict of its page is out goes to its visitor unstored, without waiting for the evict, and the next render stores.
