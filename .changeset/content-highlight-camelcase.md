---
'@ogygia/content': minor
---

`markdown.highlight` takes mdsvex 1.x's highlight options under camelCase names (`languages`, `defaultLanguage`, `onUnknownLanguage`, `lineNumbers`, `annotations`, `render`, `parseMeta`, `twoslash`) and hands them to mdsvex under its own; `highlight: { lineNumbers: true }` no longer does nothing, and `highlight: { themes }` fails with `content_markdown_option_removed`.
