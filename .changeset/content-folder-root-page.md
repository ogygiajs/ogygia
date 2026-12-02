---
'@ogygia/content': minor
---

A `folder()` collection takes its ids below its root, the folder its glob names: the folder given to `loader.folder()` or `git()`, or the fixed folder before the first `*` of a hand-written `folder(import.meta.glob('./docs/**/+doc.svx'))`, which the content plugin now reads at build. This changes URLs for a folder whose pages all sat in one subfolder: `docs/guide/01-a/+doc.svx` under `./docs` was `a` and is now `guide/a`. To keep the old ids, point the loader or the glob at the subfolder (`loader.folder('./docs/guide')`). A single page now gets its folder's name (`x/01-a/+doc.svx` → `a`) instead of failing, a `+doc.svx` at the root itself throws `content_folder_empty_id`, and a `folder()` given a map with no glob root warns `content_folder_root_unknown` in dev.
