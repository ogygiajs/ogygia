---
'@ogygia/core': patch
'@ogygia/devtools': patch
---

A comment the markup never closes, such as `<!--` or `<?x` near the end, is now read as running to the end, as the browser reads it, instead of as text.
