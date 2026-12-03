---
'@ogygia/content': minor
---

Every fence takes `{1,3-4}` line highlights, `/word/` highlights and `showLineNumbers` in its meta, and `// [!code ++]`, `[!code --]`, `[!code focus]` and `[!code highlight]` comment markers, with no setup; a line highlight past the end of its fence fails the build with `content_code_meta_invalid`.
