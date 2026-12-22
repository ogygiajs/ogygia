---
'@ogygia/core': minor
'ogygia': minor
---

`ogygia.handle()` takes the request model's options, each opt-in: `visitor` (who the request is, asked once per request chain; read with `visitor(event)`), `vary` (`cookies` and `headers` keyed by their value, `query` parameters that are part of the stored resource, plugin `owners`, and `inert` cookies), `postrender` (the page store) and `vid` (how the browser id `og-vid` is minted, and only when a plugin asks for one). Core alone writes an answer's `cache-control` from what it read: a keyed answer is private unless the edge in front proved its keys. An app that passes none of these options gets every answer as before. `READ`, `Readable` and `readable()` are new in `ogygia/server`, and `vidLine()` in `ogygia/edge-cookie`.
