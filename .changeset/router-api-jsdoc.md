---
'@ogygia/router': patch
---

The API reference no longer shows `export const entries = app.entries` (Kit refuses it): `entries()` says how to map its paths to a catch-all's param. `Load` and `Action` say to check with `satisfies`, `c.setHeaders` says how it acts when served each way, and the table-wide `load` says what a thrown `error()` stops.
