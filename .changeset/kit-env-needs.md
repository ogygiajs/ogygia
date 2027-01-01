---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

An island that reads Kit's dynamic public env (`$app/env/public`, Kit 2's `$env/dynamic/public`) on a page Kit never starts now reads the deployed server's value wherever it comes from: a server island's answer, a region a remote call renders, a page the router or a hover prefetched, a prerendered page, a federated peer (its own env). The region says `needs="env"`, and the runtime loads Kit's own `env.js` for the region's app before the island's code runs.
