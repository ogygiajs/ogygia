---
'@ogygia/content': patch
---

An `hmrDebounceMs` that is not a finite number up to 2147483647 now fails with `content_hmr_debounce_invalid` when `content()` is made, instead of at the first file change.
