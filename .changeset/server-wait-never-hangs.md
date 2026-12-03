---
'@ogygia/compiler': patch
---

The server build no longer hangs when another plugin's transform loads ogygia's server runtime module with `this.load`: once nothing moves for 30 s it goes on and warns `server_wait_gave_up`, naming the module it waited for.
