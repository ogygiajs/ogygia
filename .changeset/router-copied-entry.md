---
'@ogygia/core': patch
---

The router tells an entry the app pushed with the current history state copied into it (`history.pushState({ ...history.state, x: 1 }, '', url)`) from the entry it copied, by the browser's key: the copy is an entry of its own, and reading the page on screen no longer moves the copied entry to the copy's address. Browsers without the Navigation API cannot tell the two apart (a known limit in the router's docs).
