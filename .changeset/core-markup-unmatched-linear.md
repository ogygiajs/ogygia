---
'@ogygia/core': patch
---

Markup with many end tags that close nothing, such as deep mismatched svg, is now read in linear time instead of quadratic.
