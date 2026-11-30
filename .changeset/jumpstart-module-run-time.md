---
'@ogygia/jumpstart': patch
---

A dependency that only some pages import now runs when one of those pages first loads, as without `jumpstart()`, instead of at server start and in Kit's build analysis: such a dependency goes in a chunk of exactly the pages that load it (`deps-<n>`), not the `server` chunk, so a module that needs your hooks to run first (a message formatted with a locale) no longer breaks the build, and a page still runs its dependencies in the order it imports them.
The build now names, in one coded line (`jumpstart_file_beside`), each bundled package whose code reads a path beside its own module: such a read used to fail the build, and now fails only when a page that imports the package first loads, so the line is the place to catch it.
