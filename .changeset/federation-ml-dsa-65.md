---
'@ogygia/machine': patch
'@ogygia/federation': minor
---

Federation now signs calls with ML-DSA-65 (requires Node.js 24.7+) in a single `x-og-cap` capability token, replacing Ed25519 and legacy headers; `capability()` now allows signatures up to 8,192 characters.
