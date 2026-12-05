---
'@ogygia/compiler': patch
---

A rules build (`OGYGIA_RULES=1`) now also fails with `island_graph_late` when island code imports, at any depth, a module that was built against Kit's own `$app/*` instead of the island's.
