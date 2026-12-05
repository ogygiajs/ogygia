---
'@ogygia/compiler': patch
---

A script with an `import.meta.og` macro call that does not parse now gets a `macro_script_unparsed` warning naming the file and dialect, instead of its calls being skipped in silence.
