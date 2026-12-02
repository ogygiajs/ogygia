---
'@ogygia/content': patch
---

The `Source` type has `dynamic?: boolean`: `true` marks a source that reads its content at request time, so `withRemotes(collection).list()` defaults to `mode: 'query'`. The flag was already read; it is now typed and documented.
