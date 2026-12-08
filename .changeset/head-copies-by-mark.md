---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

An app whose islands never render `<svelte:head>` no longer ships the island head-tracking code (about 0.6 kB brotli on the first island wake).
