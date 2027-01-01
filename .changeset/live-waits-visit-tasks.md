---
'@ogygia/core': patch
---

A held region's waits end once the tick they belong to is superseded, a superseded tick never paints, and a region that leaves mid-download keeps its place in the downloads line until the download is done.
