---
'@ogygia/content': patch
---

A `git()` spec with an unsafe ref or path, such as one starting with `-` or climbing out with `..`, now fails with `content_git_spec_invalid`.
