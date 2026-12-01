---
'@ogygia/core': patch
---

A transportable class in the page seed or a provided context whose module fails to load is now tried again by the page (on its backoff, waiting for the network while offline) and, once given up, said once by each page that reads it while every region wakes with that value missing, instead of the value being quietly lost for the whole page.
