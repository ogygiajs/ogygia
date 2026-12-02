---
'@ogygia/content': patch
---

On a `dimensions()` site, an old address (`redirect_from`) follows fallback: `/de/old` redirects to `/de/new` when the German page falls back to the English one, `entries()` lists it, and `links()` reports a link to it as redirected instead of a missing page.
