---
'@ogygia/content': minor
---

A heading whose `{#id}` asks for an id an earlier heading already has (its own `{#id}`, or the one made from its text, as `## A` then `## X {#a}`) fails the build with `content_heading_id_taken`, naming the page, both headings and their lines: ids a heading asks for are never changed, so two headings would share one.
