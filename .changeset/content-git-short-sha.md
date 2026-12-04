---
'@ogygia/content': patch
---

`git()` with a short sha the remote cannot find fails with `content_git_short_sha`, which asks for the full 40-character sha, instead of git's fetch error.
