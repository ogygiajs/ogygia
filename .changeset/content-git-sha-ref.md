---
'@ogygia/content': patch
---

`import.meta.og.loader.git('owner/repo@<sha>:path')` checks out that commit: every checkout fetches the ref (a branch, a tag or a full sha) instead of cloning a branch, which refused a sha. A sha is taken only when one of the repository's own branches or tags reaches it (checked once, on its first checkout); a commit only a pull request or a fork holds fails with `content_git_sha_unreachable`.
