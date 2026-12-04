---
'@ogygia/devtools': patch
---

The profiler's page beacon no longer leaves an svg or math element closed by `/>` open, so a `<style>` after it is read as raw text, as core reads it.
