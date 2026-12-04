---
'@ogygia/core': minor
---

A callback that takes no arguments and reaches an island's props at render now stops the server render with `function_prop_cannot_cross`, instead of arriving in the browser as an empty prop.
