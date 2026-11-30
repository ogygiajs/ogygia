---
'@ogygia/compiler': patch
---

On Vite 8's dev server, a module imported into the wrong build now fails with its own message (`virtual_wrong_realm`, naming the files that imported it) instead of `The "importers" property of ModuleInfo is not supported`, which hid it.
