---
'@ogygia/rewrite': minor
---

An element rewrite's `holdContent` keeps an element's children from `render` while the element itself is rendered: they go back inside that element afterwards, even when the render moved their mark elsewhere.
