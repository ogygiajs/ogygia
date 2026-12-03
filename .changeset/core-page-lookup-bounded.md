---
'@ogygia/core': patch
---

A region rendered outside its page (a hole, a batch, a remote call) waits at most 5 s for its page's data lookup, at most 8 lookups run at once per server process, and a lookup that fails, times out or finds no place in time is now logged in production as `outside_page_data_unavailable` (once per page until it works again) instead of only in dev; the region still renders with an empty `page.data`.
