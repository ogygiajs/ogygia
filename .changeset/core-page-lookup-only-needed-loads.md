---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

A server region's page-facts lookup now runs only the server loads whose keys its regions read, plus every layout above them; a load whose keys the build cannot read still runs.
