---
'@ogygia/compiler': patch
---

On SvelteKit 2, a build whose Kit has no `src/runtime/shared-server.js` now says `kit_env_server_missing`, naming Kit's folder, where its regions used to read an empty env silently.
