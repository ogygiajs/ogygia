---
'@ogygia/core': patch
---

Each region a remote call or a page render answers now carries only the `page.data` keys its own islands read, not keys an earlier answer of the same request asked for.
