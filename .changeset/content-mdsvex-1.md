---
'@ogygia/content': minor
---

Markdown compiles with mdsvex 1.x (`^1.2.0`) and its markdown dialect, PFM, so a page written for CommonMark reads differently: `*x*` is strong and `_x_` is emphasis, `~x~` is subscript and `^x^` superscript, `~~~` opens no fence, an indented block is not code, markdown inside an HTML block is read as markdown, a `<` that opens no tag is text, and every `>` line of a blockquote needs its `>`. `npx @mdsvex/migrate src` rewrites pages to PFM (it escapes `:::`, so put back the `:::` lines of `::: tip` containers and tab groups after it runs).
