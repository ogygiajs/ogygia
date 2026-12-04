---
'@ogygia/rewrite': patch
---

A page's `og-handoff="replace"` roots now share one observer, so the inline restorer's work grows with their count, not its square (1,000 such hosts took 113 ms in Chromium).
