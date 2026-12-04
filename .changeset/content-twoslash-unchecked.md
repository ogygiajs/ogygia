---
'@ogygia/content': patch
---

A `twoslash` fence in a language no checker reads (`bash`, `css`, `svelte` without `{ svelte: true }`, or any fence while `markdown.highlight.twoslash` is off) renders as a plain highlighted block, with a `content_markdown_warning` naming `markdown.highlight.twoslash`, instead of failing the build.
