---
'@ogygia/core': patch
---

The markup walk reads `<svg>` and `<math>` as the browser does: CDATA there is text, `style`, `title` and `script` there hold markup, and HTML rules come back inside `foreignObject`, `mi` and the like, and after a tag that breaks out (`<p>`, `<div>`).
