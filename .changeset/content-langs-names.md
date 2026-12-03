---
'@ogygia/content': minor
---

The `markdown.langs` option is gone, and a config that still sets it fails the build with `content_highlight_option_removed`: every language mdsvex's highlighter has is loaded (bash, c, cpp, css, diff, dockerfile, dotenv, go, graphql, html, http, ini, javascript, json, jsonc, markdown, powershell, python, rust, shellsession, sql, svelte, toml, tsx, typescript, yaml, and their usual short names), and `highlight.languages` adds one, or a name for one. A fence in any other language renders as plain, escaped text, with a `content_markdown_warning` (`unknown_language`) once per language per file; a fence with no language renders plain with no warning.
