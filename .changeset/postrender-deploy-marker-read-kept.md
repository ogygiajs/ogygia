---
'@ogygia/postrender': patch
---

A deploy check whose build marker write landed but then failed still answers the build before when tried again, so federation still thaws its peers after a new producer build.
