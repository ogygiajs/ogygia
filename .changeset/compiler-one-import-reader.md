---
'@ogygia/compiler': patch
---

A plugin's prescan hook and the router's CSS roots no longer count an import spelled in a comment, a string or a type-only statement, as the bundler does.
