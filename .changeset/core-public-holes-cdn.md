---
'@ogygia/core': minor
'@ogygia/compiler': minor
---

A server island can be cached by a CDN: a preset with `public: 'same-for-every-visitor'` and `sMaxAge` sends `Cache-Control: public, s-maxage=…`, renders the island as a logged-out visitor, sends `no-store` if it reads anything personal, and is turned off at runtime with `OGYGIA_PUBLIC_CACHE=off`.
