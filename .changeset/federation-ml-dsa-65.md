---
'@ogygia/machine': patch
'@ogygia/federation': minor
---

Federation now signs server-to-server calls with ML-DSA-65 (FIPS 204, requires Node.js 24.7+ / OpenSSL 3.5+) in a single `x-og-cap` capability token, replacing Ed25519 and the legacy `x-og-ts`, `x-og-n` and `x-og-sig` headers; `capability()` accepts URL-safe signatures up to 8,192 characters so ML-DSA-65 and ML-DSA-87 fit.
