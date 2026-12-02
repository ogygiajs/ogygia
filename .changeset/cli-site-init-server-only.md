---
'@ogygia/cli': patch
---

`ogygia site init` keeps the collection in a server-only `src/lib/docs.server.ts`, reads it through remote functions in `src/lib/docs.remote.ts`, and turns on `kit.experimental.remoteFunctions`, so a new site builds with no `content_collection_not_server_only` warning.
