---
'@ogygia/core': patch
---

A render that reads an identity header a proxy adds (a user, email, principal, OIDC, JWT assertion or client certificate header) is now treated as personal, so its cached output is never shared across visitors.
