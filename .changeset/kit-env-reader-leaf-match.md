---
'@ogygia/compiler': patch
---

A region whose Kit env module is a pure re-export keeps `needs="env"`: the build matches the runtime's `kit-env.js` leaf module directly, so an island that reads Kit's public env loads `env.js` before it runs instead of warning `kit_env_missing?why=absent`.
