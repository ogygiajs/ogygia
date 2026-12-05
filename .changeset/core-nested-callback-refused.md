---
'@ogygia/core': patch
---

A callback inside an island prop (in an object, an array, a Map, a Set, a store or a `<Provide>` value) is now refused with `function_prop_cannot_cross` instead of crossing as an empty snippet.
