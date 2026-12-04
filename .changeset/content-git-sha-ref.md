---
'@ogygia/content': patch
---

`loader.git('owner/repo@<sha>:path')` now checks out that commit when one of the repository's own branches or tags reaches it, instead of refusing every sha.
