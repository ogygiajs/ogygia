---
'@ogygia/content': patch
---

`Frame` and a standalone `<Sidebar {site}>` read the page as `DocsShell` does: in its version and language, and in the site's request context. A bare prose link under `Frame` stays in the page's language and resolves a preview draft, and the sidebar shows the page's own coordinate instead of the default one.
