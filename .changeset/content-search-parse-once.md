---
'@ogygia/content': minor
---

`splitSections(entry)` and `stripProse(entry)` take an entry (its `source` and `meta`) and are async: a page `markdown()` compiled brings the sections its one parse read (kept in the build cache and imported only when search reads the page, so a page module carries none), so building the search index parses no page again, and a source's own markdown is parsed once. The index text is the plain text a reader sees (a `:::` container or tab group reads as its content, not its `:::` lines). Before: `splitSections(source, headings)` and `stripProse(source)`.
