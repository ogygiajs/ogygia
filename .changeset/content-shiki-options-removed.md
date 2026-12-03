---
'@ogygia/content': minor
---

The Shiki options `themes`, `defaultColor` and `code.transformers` are gone, and a config that still sets one fails the build with `content_highlight_option_removed`, naming it. Code colors are CSS now: `theme.css` sets a `--twp-<token>` color per token type, light and dark, and an app's own stylesheet can set its own.
