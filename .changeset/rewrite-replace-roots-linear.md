---
'@ogygia/rewrite': patch
---

A page's `og-handoff="replace"` roots share one observer, so the inline restorer's work grows with their count, not its square (1,000 such hosts took 113 ms in Chromium, against 8 ms without the attribute). The observer stops hearing roots that already handed off, and holds roots weakly, so a host taken out of the page and put back still hands off.
