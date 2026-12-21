---
'@ogygia/machine': minor
---

`@ogygia/machine` is now internal to ogygia: its general machine API is removed (`machine()`, `paths()`, `heldBy`, and `runDefinition` from the main entry), its error and warning tables move to `@ogygia/machine/messages`, and ogygia's packages write machines with the `$machine` build macro.
