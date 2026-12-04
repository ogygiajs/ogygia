---
'@ogygia/content': patch
---

`folder()`, `import.meta.og.loader.folder()` and `import.meta.og.loader.git()` type an entry's `meta` as `MarkdownMeta` (its headings and links) by default, instead of an empty object.
