# one-island

The size gate's island page: one `csr = false` page with one `wake: 'load'` counter, router off.
`apps/palaestra/e2e/bundle-size.ts` (its `PAGES`) builds it, serves it and counts every JS response
the page loads in Chromium, brotli. Internal. Never published or deployed.
