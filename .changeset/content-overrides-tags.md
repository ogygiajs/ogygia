---
'@ogygia/content': minor
---

`markdown.overrides.tags` takes the elements markdown writes (`a`, `img`, `code`, `pre`, `p`, `em`, `strong`, `del`, `sup`, `sub`, `blockquote`, `ul`, `ol`, `li`, `input`, `hr`, `br`, `h1`–`h6` and a table's `table`, `thead`, `tbody`, `tr`, `th`, `td`); any other tag, such as `span` or `div`, which markdown never writes, fails the build with `content_overrides_tag_unknown`.
