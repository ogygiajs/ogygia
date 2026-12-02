---
'@ogygia/content': patch
---

A `folder()` collection takes its ids below its root: the folder `loader.folder()` or `git()` names, or for a hand-written glob the folder its pages share. One page (`x/01-a/+doc.svx` → `a`), or pages all in one subfolder (`x/00-sub/01-a` → `sub/a`), keep their folders instead of losing them. A `+doc.svx` at the root itself throws `content_folder_empty_id`, instead of becoming an entry with the id `+doc.svx`, and a `+meta.json` there no longer becomes a group named `+meta.json`.
