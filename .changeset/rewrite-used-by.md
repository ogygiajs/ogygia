---
'@ogygia/rewrite': minor
---

A sheet's `usedBy` (a tag name, a `.class`, `'*'`, or a list of them) names the elements that need it in their shadow root: each restored element whose own tree has one gets the sheet's key added to its `og-shadow`. A tag name is any valid custom element name (`x-é` too), a class is anything but HTML whitespace and dots, and keys and class names split on HTML whitespace only, so a no-break space stays inside a name.
