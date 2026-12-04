---
'@ogygia/datashake': patch
'@ogygia/compiler': patch
---

A hole that reads `page.data` only in a server-only branch (`typeof window === 'undefined'`, `import.meta.env.SSR`) now keeps its page lookup: its server render read nothing before, because the answer was about the client's run.
