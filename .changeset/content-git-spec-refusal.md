---
'@ogygia/content': patch
---

`git()` reads only the repository's own refs: `HEAD`, a full sha one of its branches or tags reaches, `refs/heads/…`, `refs/tags/…`, or a bare name it resolves on the remote as a branch (else a tag) and fetches by that full name. A name the repository holds as neither (a pull request's `pull/1/head`) fails with `content_git_ref_not_found`; a ref starting with `+`, `^` or `-`, a `refs/` ref that is not a branch or tag, and a path that starts with `-`, climbs out with `..` or holds glob characters fail with `content_git_spec_invalid`. Every value the spec gives git is passed after `--end-of-options`.
