---
'@ogygia/content': minor
---

The `remark`, `rehype` and `layout` markdown options are gone, and a config that still sets one fails the build with `content_highlight_option_removed`, naming it: write `parsePlugins` (mdsvex 1.x parse plugins, passed through as mdsvex takes them) and `highlight` (mdsvex 1.x's highlight options) instead, and `templates` in place of `layout`. The exports `remarkHeadingId`, `remarkHeadings`, `remarkLinks`, `escape_svelte`, `normalize_shiki`, `StagedPlugin`, `MarkdownShikiOptions` and `MarkdownThemePair` are gone; `RemarkHeadingsOptions` is `HeadingsOptions` and the highlight options type is `MarkdownHighlightOptions`.
