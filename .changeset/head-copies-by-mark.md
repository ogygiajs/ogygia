---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

Without the router, an app whose islands never render `<svelte:head>` no longer ships island head tracking (about 0.6 kB brotli); a `<title>` such an island adds from code no longer replaces the page's.
