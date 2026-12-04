---
'@ogygia/datashake': patch
'@ogygia/compiler': patch
---

A server region whose tree imports only `navigating` or `updated` from `$app/state` or `$app/stores` no longer looks its page up on every request: datashake now tells a module that takes no page from Kit apart from one it never read. It also reads `$app/state/index.js` and `$app/stores.js` as Kit's page modules, and resolves every other import of a module it answers: one that is Kit's page module under another spelling (an alias, a deep path), one that does not resolve, or a computed `import()` makes the module read all of `page.data`.
