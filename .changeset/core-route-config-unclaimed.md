---
'@ogygia/core': minor
---

Reading a Kit page's `config` key that nothing claimed now warns `route_config_key_unclaimed` once per key; to fix it, claim the key with `b.routeConfig(key)` in your plugin's `build`, or add the package that owns it to your `dependencies`.
