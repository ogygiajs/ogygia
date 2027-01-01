---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

A page no longer carries an `application/ogygia-env` script: an island reads Kit's public env only from the `env.js` the runtime loads for its app. The `kit_env_unshipped`, `kit_env_version_unread` and `kit_env_server_missing` warnings are gone with it, and `kit_env_missing` says `absent` or `unfetched`.
