---
'@ogygia/datashake': patch
'@ogygia/compiler': patch
---

A hole whose server tree reads `page.params` or `page.route` but no `page.data` key now looks its page up, so it renders with its page's params and route instead of `{}` and `null`.
