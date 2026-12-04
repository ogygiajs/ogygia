---
'@ogygia/content': minor
---

A `markdown` option (or `markdown.code`, `markdown.highlight`, or `highlight()` option) the config does not offer fails the build with `content_markdown_option_unknown`, where it did nothing before: a snake_case spelling of an offered key (`parse_plugins`, `heading_ids`, `line_numbers`…) names the camelCase key, and any other key (an mdsvex 1.x option that is not offered, such as `components`, `footnotes` or `snippets`, included) lists the options.
