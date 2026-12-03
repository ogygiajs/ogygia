---
'@ogygia/content': minor
---

The Shiki options `themes`, `defaultColor` and `code.transformers` are gone, and a config that still sets one fails the build with `content_highlight_option_removed`, naming it. Code colors are CSS now: `theme.css` colors the tokens from nine properties, light and dark: `--twp-fg`, `--twp-comment`, `--twp-keyword`, `--twp-string`, `--twp-constant`, `--twp-function`, `--twp-type`, `--twp-tag` and `--twp-deleted`.
