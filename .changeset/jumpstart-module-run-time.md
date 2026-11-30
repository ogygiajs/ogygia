---
'@ogygia/jumpstart': patch
---

On Rolldown 1.3.3 or later (Vite 8.4), each module of the server build now runs when, and in the order, it runs without `jumpstart()`: a dependency that only some pages import runs when the first of them loads, not at server start and not in Kit's build analysis, so a module that needs your hooks to run first (a message formatted with a locale they set) no longer breaks the build. The server build turns on Rolldown's `strictExecutionOrder` for this and keeps its few chunks; each module is wrapped in a small function, so on a 225-block app the server output is about a tenth larger and the first request to its block page about 10 ms slower. On an older Rolldown, the build says, in one coded line (`jumpstart_run_order`), that every bundled dependency still runs at server start.
The build now names, in one coded line (`jumpstart_file_beside`), each bundled package whose code reads a path beside its own module: such a read used to fail the build, and now fails only when a page that imports the package first loads, so the line is the place to catch it.
