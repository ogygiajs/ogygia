---
'@ogygia/content': minor
---

`site.emit.search()` is typed to take no options, as it never used them: `search.json` holds slugs, the same under every mount. Drop the `{ base }` argument.
