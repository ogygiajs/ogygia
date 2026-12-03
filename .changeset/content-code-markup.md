---
'@ogygia/content': minor
---

Code block markup changed, so CSS written for Shiki's markup, or for the old diff classes, no longer applies: a block is `pre.twinkleplop` (with `has-highlight`, `has-diff-add`, `has-diff-del`… for what its lines carry), each line a `span.l` (with `highlight`, `diff-add`, `diff-del` or `focus`), each token a `span.tok <type>`, a line number a `span.ln`, and a `/word/` match `.highlighted-word`. A `+++` / `---` line from `diff_markers()` is classed `diff-add` / `diff-del` (it was `og-diff og-diff-add` / `og-diff og-diff-remove`), and its block `has-diff-add` / `has-diff-del` (it was `og-has-diff`).
