---
'@ogygia/rewrite': patch
---

A rewrite no longer writes its dropped-tag mark on a second `<body>` or `<html>` inside a matched element, where the browser would copy it onto the page's own.
