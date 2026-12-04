---
'@ogygia/content': patch
---

The `Source` type now has `dynamic?: boolean`, which marks a source read at request time so `withRemotes(collection).list()` defaults to `mode: 'query'`.
