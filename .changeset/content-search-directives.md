---
'@ogygia/content': patch
---

The search index reads a page with a `:::name` directive, and a page mdsvex refuses fails the index with `content_search_page_refused` (and the macro check with `content_markdown_compile_failed`, naming the page), not with mdsvex's bare error or a partial read.
