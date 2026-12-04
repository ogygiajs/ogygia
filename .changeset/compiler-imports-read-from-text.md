---
'@ogygia/compiler': patch
---

A module that does not parse, whose imports ogygia then reads from its text, is now said in dev and in `OGYGIA_RULES=1` builds (`imports_read_from_text`), and a rules build whose bundler graph holds none of the island modules fails with `island_graph_unmatched` instead of passing unchecked.
