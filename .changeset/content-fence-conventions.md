---
'@ogygia/content': minor
---

Fences follow mdsvex 1.x's conventions with no setup: `{1,3-4}` line highlights, `/word/` highlights and `showLineNumbers` in the meta, and the `// [!hl]`, `[!add]`, `[!del]`, `[!focus]`, `[!err]` … comment annotations. Shiki's `// [!code ++]` notation is not on by default (add `shiki_notation()` from `mdsvex/highlight` to `markdown.highlight.annotations`). A meta that now fails the build with `content_markdown_compile_failed`: a line past the end of its fence (`{9}` on a 3-line fence), `{0}`, or a range that runs backwards (`{2-1}`).
