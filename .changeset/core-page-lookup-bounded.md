---
'@ogygia/core': patch
---

A region rendered outside its page (a hole, a batch, a remote call) waits at most 5 s for its page's data lookup, and a server process runs at most 8 page loads for lookups at once: a load that outlives its lookup keeps its place until it really ends, and while every place is held that way new lookups miss at once instead of starting more loads; a lookup that fails, times out or finds no place is now logged in production as `outside_page_data_unavailable` (once per page until it works again, at most 10 lines a minute) instead of only in dev, and the region still renders with an empty `page.data`.
