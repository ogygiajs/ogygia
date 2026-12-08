---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

The hydrate chunk no longer ships the head marker pass when no island renders `<svelte:head>`, nor a peer fragment's hydrate call without federation.
