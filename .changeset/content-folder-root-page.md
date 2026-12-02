---
'@ogygia/content': patch
---

A `+doc.svx` at the top of a `folder()` collection throws `content_folder_empty_id`, instead of becoming an entry with the id `+doc.svx`. A `+meta.json` at the top no longer becomes a group named `+meta.json`.
