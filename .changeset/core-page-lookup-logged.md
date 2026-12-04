---
'@ogygia/core': patch
---

A failed page lookup is now logged in production as `outside_page_data_unavailable`, with a rate limit, and the region still renders with an empty `page.data`.
