---
'@ogygia/content': minor
---

`langs` names twinkleplop's languages (bash, c, cpp, css, diff, dockerfile, dotenv, go, graphql, html, http, ini, javascript, json, jsonc, markdown, powershell, python, rust, shellsession, sql, svelte, toml, tsx, typescript, yaml, and their usual short names), and a name it does not know fails the build with `content_langs_unknown`. A fence in any other language renders as plain, escaped text, with a `content_markdown_warning` (`unknown_language`) once per language per file; a fence with no language renders plain with no warning.
