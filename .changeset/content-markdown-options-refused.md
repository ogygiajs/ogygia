---
'@ogygia/content': minor
---

A `markdown` option (or `markdown.code`, or `highlight()` option) the config does not offer fails the build, where it did nothing before: a snake_case spelling of an offered key (`parse_plugins`, `default_template`, `heading_ids`…) with `content_markdown_option_unknown` naming the camelCase key, an mdsvex 1.x option that is not offered (`components`, `directives`, `footnotes`, `links`, `importImages`, `smartPunctuation`, `snippets`, `sources`…) with `content_markdown_option_not_offered`, and any other key with `content_markdown_option_unknown`, listing the options.
