---
'@ogygia/compiler': patch
---

An `OGYGIA_RULES=1` build whose bundler graph holds none of the island modules now fails with `island_graph_unmatched` instead of passing its late-join check unchecked.
