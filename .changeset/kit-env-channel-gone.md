---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

A page no longer carries an `application/ogygia-env` script, so an island reads Kit's public env only from the `env.js` the runtime loads for its app.
