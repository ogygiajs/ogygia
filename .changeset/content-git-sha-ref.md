---
'@ogygia/content': patch
---

`import.meta.og.loader.git('owner/repo@<sha>:path')` checks out that commit: every checkout now fetches the ref (a branch, a tag or a full sha) instead of cloning a branch, which refused a sha. A spec whose owner, repo or ref starts with `-` is refused as invalid.
