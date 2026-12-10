---
'@ogygia/content': patch
---

An image's alt text keeps every word of its markdown on a page, an overridden page and in `md()`: a code span keeps its text (without the backticks) and a `{…}` stays text that runs nothing (``![a {b} `c` d](/i.png)`` gives `alt="a &#123;b&#125; c d"`).
