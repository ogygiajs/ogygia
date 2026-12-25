---
'@ogygia/postrender': patch
---

A clear is no longer undone when the store refuses a stale render's take-back on every try: this process neither serves nor stores that page until the TTL it was put with passes.
