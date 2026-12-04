---
'@ogygia/core': patch
---

A region whose hydrate fails now keeps the HTML the server sent, and one whose render reads a class whose module failed to download fails at once instead of rendering again.
