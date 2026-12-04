---
'@ogygia/datashake': patch
'@ogygia/compiler': patch
---

A hole that reads `page.data` only in a server-only branch (`typeof window === 'undefined'`, `import.meta.env.SSR`) now keeps its page lookup instead of rendering without the page's data.
