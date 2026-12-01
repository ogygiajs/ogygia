---
'@ogygia/core': patch
---

A client navigation to a page of the same build whose runtime script has the same file at another address (a proxy or CDN rewrite, or a corrupted response) no longer adds a second runtime script to the head: the head keeps the document's own runtime script, which takes on the next page's mark, instead of collecting a new copy on each such page that every later read of the runtime script found first.
