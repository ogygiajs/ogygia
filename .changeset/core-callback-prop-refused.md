---
'@ogygia/core': patch
---

A callback that takes arguments, handed to an island from a component's props, now stops the render with `function_prop_cannot_cross` instead of crossing silently as an empty snippet.
