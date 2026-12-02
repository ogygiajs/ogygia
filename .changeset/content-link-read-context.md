---
'@ogygia/content': patch
---

A bare prose link resolves in the page's read context: under a preview, a link to a page only the preview sees resolves, in `DocsShell` and in a body a query `page` remote bakes. `DocsShell` also reads its nav and switcher in the site's request context.
