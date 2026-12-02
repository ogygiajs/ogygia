---
'@ogygia/rewrite': minor
---

An element rewrite's `hold` (the forms of `match`, or a test that also gets `el.restored`) keeps elements inside a matched one from `render`: each is sent as a mark, `<og-held og-i="N"></og-held>`, and put back where the render left it, with the attributes the render wrote on the mark (classes join on HTML whitespace only). A mark the render dropped, repeated or made up fails the element with the new code `rewrite_held_lost`; a mark the render broke (a no-break space inside it) fails it with `rewrite_element_failed`.
