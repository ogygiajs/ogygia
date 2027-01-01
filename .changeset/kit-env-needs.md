---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

An island that reads Kit's dynamic public env on a page Kit never starts (a server island, a prerendered or prefetched page, a federated peer) now reads the deployed server's value from Kit's own `env.js`.
