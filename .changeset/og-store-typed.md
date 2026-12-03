---
'@ogygia/core': patch
---

`import.meta.og.store` now has a type, so a strict app that uses it passes `svelte-check` and `tsc`.
