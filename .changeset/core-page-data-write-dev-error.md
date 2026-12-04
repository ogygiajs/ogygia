---
'@ogygia/core': patch
---

In dev, a region rendered outside its page that writes into `page.data` now throws `outside_page_data_write`, since a page's holes share that data.
