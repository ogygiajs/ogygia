---
'@ogygia/compiler': patch
---

When the server build's wait for every module gives up on a module the bundler never begins, it now says so with `server_wait_gave_up`, and comes back to that module if the bundler begins it later.
