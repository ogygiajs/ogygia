---
'@ogygia/compiler': patch
---

A plugin's prescan hook, the router's modules and their CSS roots now read a module's imports the way the bundler does: an import spelled in a comment, a string or a type-only statement no longer counts, and a prescan hook also sees an `import()` of a literal string (router CSS roots still come from static imports only).
