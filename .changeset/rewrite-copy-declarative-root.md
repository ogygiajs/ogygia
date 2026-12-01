---
'@ogygia/rewrite': patch
---

A restored element in a region answer or an incoming page gets a declarative shadow root on the copy the runtime inserts, so a component that always calls `attachShadow()` gets the root back emptied instead of throwing `NotSupportedError`.
