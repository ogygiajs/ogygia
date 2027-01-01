---
'@ogygia/compiler': patch
---

A markdown page's scripts and expressions are found with its markdown format's own parser (mdsvex 1.x for `@ogygia/content`), so a fence or code span is never read as Svelte, as mdsvex reads it; `micromark` is no longer a dependency.
