---
'@ogygia/core': patch
---

A region sheet already inlined in the head is not duplicated as a link on a client navigation or a hole answer: both representations name one sheet by their resolved URL, so the existing node stays and the sheet is not fetched again.
