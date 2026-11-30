---
'@ogygia/rewrite': patch
---

Since 0.16, a root restored onto an element that is not defined yet is a declarative one, not one made by `attachShadow()`. Code that hooked `attachShadow` to see restored roots should listen for `ogygia:restored` instead.
