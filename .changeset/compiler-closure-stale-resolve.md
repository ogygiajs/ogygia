---
'@ogygia/compiler': patch
---

When a package moves to another version during a watch session, the island walk asks the bundler again for an import whose file is gone, instead of stopping there and letting the new file join the island graph late.
