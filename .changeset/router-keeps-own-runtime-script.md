---
'@ogygia/core': patch
---

A client navigation no longer adds the next page's runtime script to the head when its address differs from the live one's (a changed byte on the way): the head keeps only the document's own runtime script, which takes on the next page's mark, instead of collecting a new copy on each such page that every later read of the runtime script found first.
