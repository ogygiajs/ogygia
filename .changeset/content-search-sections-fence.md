---
'@ogygia/content': patch
---

The search index no longer starts a section at a `##` line inside a code fence, or at a heading of a depth `markdown.headings` does not collect: every section keeps its own anchor and heading, and a fence's code stays out of the index.
