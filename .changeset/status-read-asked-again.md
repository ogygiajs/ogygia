---
'@ogygia/core': patch
---

A lazy chunk whose dependency failed to download now says `chunk_reload_needed` in Safari even when the download of core's own status check broke too (for example, during a short outage). That check is now asked for again under a fresh URL, like every other lazy chunk. Before, the browser kept it failed for the page, the chunk was asked for again and again, and the island ended with `island_load_failed` and no word that a reload would fix it.
