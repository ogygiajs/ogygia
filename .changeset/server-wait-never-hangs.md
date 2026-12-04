---
'@ogygia/compiler': patch
---

The server build no longer hangs when another plugin loads ogygia's server runtime module with `this.load`, and it warns with a code when that wait is slow or gives up.
