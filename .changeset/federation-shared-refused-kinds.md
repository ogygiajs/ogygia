---
'@ogygia/federation': patch
---

Shared state now refuses a `URL`, `URLSearchParams`, boxed primitive or Temporal value with `shared_state_not_plain` on every write, where it stored them before; store `url.href`, the string or the primitive instead.
