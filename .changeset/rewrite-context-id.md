---
'@ogygia/rewrite': minor
---

`ctx.id()` gives a render a new id on each call, unique within the page: `"1"`, `"2"`, … in a document, and behind a short random prefix of the answer's own in a region answer or a page the router fetches, so it never clashes with the page it lands in. Equal elements whose render takes an id each get a render of their own. `.check()` and `.html()` contexts have it too.
