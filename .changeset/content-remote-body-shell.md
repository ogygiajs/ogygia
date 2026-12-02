---
'@ogygia/content': patch
---

A page body that crosses the `page` remote renders inside its site, as it does under the shell: bare prose links resolve under the mount and element overrides (`site({ components })`, `markdown.overrides: true`) apply, instead of the body rendering with no shell context and links left as written.
