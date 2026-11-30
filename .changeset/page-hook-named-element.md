---
"@ogygia/core": patch
"@ogygia/rewrite": patch
---

A page with an element whose `id` (or a form's, img's, embed's or object's `name`) is one of ogygia's page hooks, such as `<div id="__og_carry">`, no longer breaks the morph, a navigation, an answer's parse or the restorer with `TypeError: … is not a function`: a hook is called only when it is a function.
