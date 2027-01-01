---
'@ogygia/router': patch
'@ogygia/core': patch
---

A late region placed inside a streamed page's slot now belongs to that slot: when the page throws (its error card) or its next part replaces the part that held the region, the region's work is cancelled on the server and its chunk is never sent, instead of being baked and then dropped by the browser with no word. In dev, a late chunk that still finds its slot gone is said as `late_slot_missing`.
