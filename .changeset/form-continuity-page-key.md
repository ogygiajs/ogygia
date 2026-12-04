---
'@ogygia/core': patch
---

Form continuity files saved fields under the page's path and query, as the router names a page, so `/search?q=a` and `/search?q=b` no longer share fields, and a navigation that redirects restores the fields of the page it lands on.
