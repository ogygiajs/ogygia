---
'@ogygia/core': patch
---

The markup walk reads `<svg>` and `<math>` as the browser does: CDATA there is text, `style`, `title` and `script` there hold markup, and HTML rules come back inside `foreignObject`, `mi` and the like, and after a tag that breaks out (`<p>`, `<div>`).
An end tag inside svg that closes an HTML element around it (`<foreignObject><div><svg></div>`) closes that svg too, as the browser does.
