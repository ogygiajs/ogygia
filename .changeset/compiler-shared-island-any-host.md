---
'@ogygia/compiler': patch
---

An island used by several components now ships when the server bundle has any of them, not only the first by path: a page could lose a shared island's chunk when an unused component sorted before its route.
