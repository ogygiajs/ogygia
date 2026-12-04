---
'@ogygia/content': patch
---

`git()` now reads only the repository's own branches and tags, and a name it holds as neither, such as `pull/1/head`, fails with `content_git_ref_not_found`.
