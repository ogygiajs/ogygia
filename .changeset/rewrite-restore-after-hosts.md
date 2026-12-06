---
'@ogygia/rewrite': patch
---

A restore now goes after every host it restores: a host after `</body>` inside an open region, or on a page with no `</body>`, is restored instead of keeping its ogygia marks.
