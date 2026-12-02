---
'@ogygia/content': patch
---

A `dimensions()` outline's `tree(base, ctx)` warns in dev when it is called the old way: `content_tree_coordinate_in_context` (once per outline and axis) when a context key is named like an axis, and `content_tree_third_argument` (once per outline) when a third argument is passed, which is not read.
