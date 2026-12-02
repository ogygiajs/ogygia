---
'@ogygia/content': patch
---

`git()` refuses, with `content_git_spec_invalid`, a spec whose owner, repo, ref or path starts with `-`, a ref under `refs/` that is not a branch or a tag (`refs/pull/…`), and a path that climbs out with `..` or holds glob characters; every value the spec gives git is passed after `--end-of-options`.
