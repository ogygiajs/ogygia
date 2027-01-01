---
'@ogygia/core': patch
---

On SvelteKit 3, a public server island's render can call `cookies.parse`, which reads nothing of the visitor's and so keeps the hole shareable.
