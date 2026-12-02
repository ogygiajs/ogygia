---
'@ogygia/content': patch
---

`import.meta.og.loader.git('owner/repo@<sha>:path')` checks out that commit: every checkout now fetches the ref (a branch, a tag or a full sha) instead of cloning a branch, which refused a sha. A short sha fails with `content_git_short_sha`, which asks for the full 40-character one. A spec with no `:path` checks out the whole repository. A spec whose owner, repo, ref or path starts with `-`, or whose path climbs out with `..`, is refused as invalid, and every value the spec gives git is passed after `--end-of-options`.
