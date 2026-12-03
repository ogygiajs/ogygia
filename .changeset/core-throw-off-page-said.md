---
'@ogygia/core': patch
---

An island whose own code takes its region off the page and then throws as it mounts now says its failure (`island_hydrate_failed`); before, the throw was dropped without a word.
