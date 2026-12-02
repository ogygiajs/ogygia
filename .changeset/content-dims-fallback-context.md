---
'@ogygia/content': patch
---

`site.page(slug, { context })` works out `fallback` in the read context it was given, so a translated draft visible in preview no longer says it fell back to the default language.
