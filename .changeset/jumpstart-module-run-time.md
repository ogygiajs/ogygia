---
'@ogygia/jumpstart': patch
---

A dependency that only some pages import now runs when one of those pages first loads, as without `jumpstart()`, instead of at server start and in Kit's build analysis: such a dependency goes in a chunk of the pages that load it, not the `server` chunk, so a module that needs your hooks to run first (a message formatted with a locale) no longer breaks the build.
