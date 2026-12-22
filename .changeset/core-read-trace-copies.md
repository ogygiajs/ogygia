---
'@ogygia/core': patch
---

Two copies of core loaded in one process (a plugin's build beside the app's source) share one read trace, so a render's reads are never lost and a hole that read a visitor's cookie is never kept for everyone.
