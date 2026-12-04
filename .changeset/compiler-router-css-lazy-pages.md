---
'@ogygia/compiler': patch
'@ogygia/core': patch
---

A server-router page that a router module imports with `import()` now has its component CSS linked, in dev and in a build, without loading it when the router starts.
