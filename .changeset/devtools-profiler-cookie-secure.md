---
'@ogygia/devtools': patch
---

The profiler's session, device and beacon cookies are `Secure` behind a proxy that ends TLS, as Kit's own are; only a dev server or plain http to localhost gets them without it.
