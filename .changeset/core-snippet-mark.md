---
'@ogygia/compiler': patch
'@ogygia/core': patch
---

The server build marks compiled snippets, implicit children and `createRawSnippet`, so empty snippets cross and a plain function prop, or a snippet precompiled in a package's `.js`, is refused without running.
