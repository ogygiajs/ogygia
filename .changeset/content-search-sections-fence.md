---
'@ogygia/content': patch
---

The search index splits a page into sections where the markdown parser finds its headings, for every source and for `splitSections`: a `##` line in a code fence, an HTML comment, an HTML block or a `<script>` starts no section; headings inside `:::` tabs and containers each start their own; CRLF and CR files split the same; and a collected heading the source does not show keeps its own (empty) section instead of shifting the anchors after it.
