---
'@ogygia/compiler': patch
---

A server region that hands the page to an imported helper (`lang(page)`) looks its page up only when the helper reads `page.data`, `page.params` or `page.route`.
