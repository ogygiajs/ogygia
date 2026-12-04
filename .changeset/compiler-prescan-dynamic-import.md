---
'@ogygia/compiler': patch
---

A plugin's prescan hook now also sees a module that imports its package only through an `import()` of a literal string.
