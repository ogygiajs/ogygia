---
'@ogygia/content': patch
---

An image's alt text keeps its markdown source word for word on a page, an overridden page and in `md()` (HTML, `{…}` tags, code spans and emphasis marks included), always as plain text that runs nothing (``![a {b} `c` <i>d</i>](/i.png)`` gives ``alt="a &#123;b&#125; `c` &lt;i&gt;d&lt;/i&gt;"``).
