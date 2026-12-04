---
'@ogygia/compiler': patch
---

A server region that hands the page to an imported helper (`lang(page)`) looks its page up only when the helper reads `page.data`, `page.params` or `page.route`: the server build now follows the helper before it answers, where it counted every such call as a read.
