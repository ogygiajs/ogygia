---
'@ogygia/content': patch
---

The `content_search_engine_missing` message and the search JSDoc call `@orama/orama` a dependency of `@ogygia/content`, as the package installs it, instead of an optional peer to install.
