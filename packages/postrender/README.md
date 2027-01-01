# @ogygia/postrender

The page store for [ogygia](https://ogygiajs.dev): a page whose render read nothing personal, or
only what a CDN can key on, is kept in a shared store and at the edge, keyed by the varies its
render read, and evicted and purged when its content changes.

## Entries

- `@ogygia/postrender`: the backends (`memory`, `tiered`, `defineBackend`) and `defineEdge`.
- `@ogygia/postrender/valkey`, `/upstash`, `/cloudflare-kv`: shared backends.
- `@ogygia/postrender/cloudflare`, `/akamai`, `/cloudfront`: each CDN's origin half (grants,
  purges, its configuration check).
- `@ogygia/postrender/edge/cloudflare`, `/edge/akamai`, `/edge/cloudfront`: each CDN's edge half.
- `@ogygia/postrender/edge`: the one key grammar, the walk and the log record every half shares.
- `@ogygia/postrender/defaults`: every named default, with its reason.
- `@ogygia/postrender/testing`: the conformance kit a backend runs in its own tests.

See the docs for the page store's guide.
