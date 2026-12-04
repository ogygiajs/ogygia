---
'@ogygia/rewrite': minor
---

An element with `og-handoff="replace"` hears `ogygia:handoff` (bubbles, composed, `detail: { host, root }`) once, right after its component's first write removed the server's tree, before paint.
