---
'@ogygia/compiler': patch
---

An `OGYGIA_RULES=1` build that ships island code but whose bundler graph holds none of the island modules now fails with `island_graph_unmatched`; a holes-only or lakes-only app passes.
