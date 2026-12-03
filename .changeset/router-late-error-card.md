---
'@ogygia/router': patch
---

The error card of a late region or a streamed page part shows the visitor no detail of an unexpected error; the server logs it as `late_region_failed`. An `error(status, message)` thrown on purpose still shows its message, and ogygia's own failure shows its code (a streamed page yielding a region that did not bake is now `region_not_baked`, and a yield that is neither a region nor html is `stream_yield_invalid`).
