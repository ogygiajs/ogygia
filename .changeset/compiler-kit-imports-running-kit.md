---
'@ogygia/compiler': patch
---

A build that runs a second SvelteKit copy (a vite.config outside the app root) now sends every `@sveltejs/kit` import to the running copy, so errors and redirects the app throws are recognised.
