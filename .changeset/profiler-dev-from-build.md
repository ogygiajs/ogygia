---
'@ogygia/devtools': patch
---

The profiler no longer opens without a login when a production build's server starts with `NODE_ENV=development`: only a dev server skips the login.
