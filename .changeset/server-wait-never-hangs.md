---
'@ogygia/compiler': patch
---

The server build no longer hangs when another plugin's transform loads ogygia's server runtime module with `this.load`: it says `server_wait_slow` after 30 s, and after ten minutes with nothing settling it goes on and warns `server_wait_gave_up`, naming the module it waited for. A slow but healthy module is still waited for.
