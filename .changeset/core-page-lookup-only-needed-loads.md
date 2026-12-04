---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

A server region's page-facts lookup now runs every layout load and skips the page's own server load when the build proves it returns no key the regions read.
