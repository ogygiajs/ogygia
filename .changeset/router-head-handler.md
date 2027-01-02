---
'@ogygia/router': patch
---

A `HEAD` request now runs the endpoint's own `HEAD` handler when it has one, where it always ran `GET` and answered 405 on an endpoint with only `HEAD`.
