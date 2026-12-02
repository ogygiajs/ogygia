---
'@ogygia/core': patch
---

`ogygia.handle()` records the cookies a request sets from the moment it runs, a same-origin `event.fetch` sub-request's included, so an answer a plugin builds outside Kit's `resolve` (a route table on the hook) can send them; in dev, a cookie a hook set before `ogygia.handle()` ran is said as `cookie_set_before_handle`, since it cannot reach such an answer.
