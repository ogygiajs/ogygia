---
'@ogygia/rewrite': patch
---

`.check()` restores into a document of its own and leaves nothing in the page running the test: no sheets moved into its head, no restore warnings logged for it to print later.
