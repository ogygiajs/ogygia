---
'@ogygia/core': patch
---

A cookie that a sub-request the app answered sets after a hook-served answer has gone out now rejects that `event.fetch` with `cookie_after_answer`, as a late `cookies.set` throws, instead of being dropped without a word.
