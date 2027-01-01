---
'@ogygia/core': patch
'@ogygia/content': patch
---

Built modules no longer start with a stray `import.meta.env?.DEV;` statement, and keep their file-head JSDoc.
