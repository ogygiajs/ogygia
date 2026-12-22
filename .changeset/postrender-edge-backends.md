---
'@ogygia/postrender': minor
---

`@ogygia/postrender` is the page store's backends and edges: `memory`, `tiered` and `defineBackend`, the `valkey`, `upstash` and `cloudflareKv` backends, each CDN's origin half (`@ogygia/postrender/cloudflare`, `/akamai`, `/cloudfront`: grants, tag purges sent twice, and the configuration check) and edge half (`/edge/cloudflare`, `/edge/akamai`, and `cloudfrontFunction()` with its KeyValueStore publisher), the one key grammar and walk every edge runs (`/edge`), the named defaults (`/defaults`) and the backend conformance kit (`/testing`).
