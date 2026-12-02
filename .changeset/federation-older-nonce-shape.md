---
'@ogygia/federation': patch
---

A signed call that carries only the older headers is refused unless its `x-og-n` nonce is empty or up to 128 URL-safe characters (`A-Z a-z 0-9 _ -`).
