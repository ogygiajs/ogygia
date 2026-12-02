---
'@ogygia/content': patch
---

`git('owner/repo')` with no `:path` checks out the whole repository, instead of failing on newer git (`sparse-checkout set /`).
