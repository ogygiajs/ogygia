---
'@ogygia/rewrite': minor
---

A restored element's plan can say `og-handoff="replace"`: the server's tree in its shadow root goes the first time the upgraded component writes into the root (for a library that renders into the root it finds, next to what is there, which showed it twice). `og-handoff="adopt"`, the default, keeps today's behavior; another value is adopt, said once per element name as `restore_handoff_unknown`.
