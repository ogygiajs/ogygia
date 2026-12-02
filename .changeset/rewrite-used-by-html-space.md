---
'@ogygia/rewrite': patch
---

`usedBy` splits `og-shadow` keys and `class` names on HTML whitespace only, so a key or class holding a no-break space stays whole.
