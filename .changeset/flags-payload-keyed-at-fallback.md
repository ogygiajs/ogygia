---
'@ogygia/flags': patch
---

A cached page that shows a flag's payload (`withValue`, or `flags.decisions()`) is served only to visitors with that payload, also when it was rendered with the `fallback` payload. A page that calls `flags.decisions()` on an assignment an adapter could answer is no longer cached; `flags.read()` of it still is. Payloads are told apart by a 64-bit hash, and two different dates, maps, sets or bigints no longer count as one payload. In production, a `request: false` adapter that reads the request and then gives no answer makes the page private.
