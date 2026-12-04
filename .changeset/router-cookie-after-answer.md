---
'@ogygia/router': patch
---

A cookie set after a hook-served answer has gone out (from a late region, or a streamed page after its first part) throws `cookie_after_answer` instead of being dropped without a word, as Kit refuses one after its response.
