---
'@ogygia/content': minor
---

A `twoslash` fence that also asks for line highlights, line numbers, diff or inline markers, or `// [!…]` annotations renders without twoslash, with a `content_markdown_warning` (mdsvex's `meta_prop_ignored`) naming what it asked for, instead of dropping those marks with no word: twinkleplop's twoslash renderer does not draw them yet.
