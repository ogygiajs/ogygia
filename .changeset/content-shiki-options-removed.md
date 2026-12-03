---
'@ogygia/content': minor
---

The Shiki options `themes`, `defaultColor` and `code.transformers` are gone, and a config that still sets one fails the build with `content_highlight_option_removed`, naming it. Code colors are CSS now, and Shiki's markup and CSS no longer apply: a block is `pre.twinkleplop` (with `has-highlight`, `has-diff-add`… for what its lines carry), each line a `span.l` (with `highlight`, `diff-add`, `diff-del` or `focus`), each token a `span.tok <type>`, a line number a `span.ln`, a `/word/` match `.highlighted-word`, and `theme.css` colors the tokens from nine properties, light and dark: `--twp-fg`, `--twp-comment`, `--twp-keyword`, `--twp-string`, `--twp-constant`, `--twp-function`, `--twp-type`, `--twp-tag` and `--twp-deleted`.
