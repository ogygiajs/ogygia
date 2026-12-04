---
'@ogygia/content': minor
---

Twoslash hovers: set `markdown.highlight.twoslash` to `true` (`{ svelte: true }` for Svelte fences too), install `@twinkleplop/twoslash` (and `@twinkleplop/twoslash-svelte`), optional peers, import `@twinkleplop/twoslash/style.css`, and mark a fence `twoslash` in its meta. A map of language to highlighter (mdsvex's own form) is passed to mdsvex as it is, for a checker with options of its own. A missing package fails the build with `content_twoslash_missing`. Each language's checker starts at its first `twoslash` fence, and a code block's copy button leaves the hover text out. A `twoslash` fence that also asks for line highlights, line numbers, diff or inline markers, or `// [!…]` annotations renders without twoslash, with a `content_markdown_warning` (mdsvex's `meta_prop_ignored`) naming what it asked for: twinkleplop's twoslash renderer does not draw them yet.
