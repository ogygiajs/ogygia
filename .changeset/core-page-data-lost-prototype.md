---
'@ogygia/core': patch
---

Page data, seeds and the env seed now refuse a value cut off from its built-in prototype, or built on an app object with no prototype, with the coded error `value_lost_its_prototype`.
