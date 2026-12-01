---
'@ogygia/datashake': minor
---

`@ogygia/data-shake` is now `@ogygia/datashake`, and its plugin `dataShake()` is now `datashake()`; the old names are gone. Change your dependency and your import: `import { dataShake } from '@ogygia/data-shake/vite'` becomes `import { datashake } from '@ogygia/datashake/vite'`, and list `datashake()` in your plugins.
