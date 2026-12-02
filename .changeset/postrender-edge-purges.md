---
'@ogygia/postrender': patch
---

Edge purges: `invalidateWhere({ prefix: '/' })` reaches every page at Akamai (each page now carries `p:/`) and CloudFront (`/*`, not `//*`), CloudFront paths are escaped for its XML, and the URL purges of one invalidation go to each edge in batched calls.
