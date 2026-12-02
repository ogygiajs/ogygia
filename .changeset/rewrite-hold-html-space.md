---
'@ogygia/rewrite': patch
---

A held element's class joins a mark's class on HTML whitespace only, and a no-break space written into a held mark fails the element (`rewrite_element_failed`) instead of being dropped.
