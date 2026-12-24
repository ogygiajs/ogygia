---
'@ogygia/core': patch
---

A held region's stylesheet and island-load waits end the moment the tick they belong to is superseded, instead of waiting out a slow download to find that out.
