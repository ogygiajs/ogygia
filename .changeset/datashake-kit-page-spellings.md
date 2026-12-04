---
'@ogygia/datashake': patch
---

datashake reads `$app/state/index.js` and `$app/stores.js` as Kit's page modules, and resolves every other import of a module whose `page.data` keys it pinned: one that resolves into Kit's page state under another spelling (an alias, `$app/state/server.js`), one that does not resolve, or a computed `import()` makes that module read all of `page.data`, so its region looks its page up.
