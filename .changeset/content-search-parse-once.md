---
'@ogygia/content': minor
---

`splitSections(entry)` and `stripProse(entry)` now take an entry and are async, so the search index reuses each page's one parse (before: `splitSections(source, headings)` and `stripProse(source)`).
