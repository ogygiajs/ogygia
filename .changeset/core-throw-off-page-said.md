---
'@ogygia/core': patch
---

A region whose component takes the region off the page and then throws as it mounts now says its failure (`island_hydrate_failed`); before, the throw was dropped without a word.
