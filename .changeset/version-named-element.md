---
"@ogygia/core": patch
"@ogygia/compiler": patch
---

A page with a form named `__ogygia` that has a control named `v` (or any page element named `__ogygia`) no longer stops the runtime's boot, or a Kit page's app, with `TypeError: … add is not a function`: the version goes on `window.__ogygia.v` only when that is the window's own object holding a Set, and is written there fresh otherwise.
