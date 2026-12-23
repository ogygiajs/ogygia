---
'@ogygia/postrender': minor
---

`@ogygia/postrender` keeps rendered pages in a backend (`memory`, `valkey`, `upstash`, `cloudflareKv` or your own with `defineBackend`), serves them from Cloudflare, Akamai or CloudFront with an edge half, and tests both with `@ogygia/postrender/testing`.
