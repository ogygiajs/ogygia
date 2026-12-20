---
'@ogygia/machine': minor
---

`@ogygia/machine` is now internal to ogygia, and its general machine API is removed (`machine()`, `paths()`, `heldBy`, `runDefinition` from the main entry, and the error and warning tables): ogygia's packages write machines with the `$machine` build macro.
